package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/objectstore"
)

type HelpContent struct {
	pool *pgxpool.Pool
	obj  *objectstore.Client
}

func NewHelpContent(pool *pgxpool.Pool, obj *objectstore.Client) *HelpContent {
	return &HelpContent{pool: pool, obj: obj}
}

type helpArticleDTO struct {
	ID          uuid.UUID `json:"id"`
	Slug        string    `json:"slug"`
	Title       string    `json:"title"`
	Locale      string    `json:"locale"`
	Status      string    `json:"status"`
	ContentHTML string    `json:"content_html"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type helpArticleListRowDTO struct {
	ID               uuid.UUID `json:"id"`
	Slug             string    `json:"slug"`
	Title            string    `json:"title"`
	Locale           string    `json:"locale"`
	Status           string    `json:"status"`
	AssignmentsCount int       `json:"assignments_count"`
	UpdatedAt        time.Time `json:"updated_at"`
}

type helpAssignmentDTO struct {
	ID           uuid.UUID `json:"id"`
	ArticleID    uuid.UUID `json:"article_id"`
	MatchType    string    `json:"match_type"`
	RoutePattern string    `json:"route_pattern"`
	Audience     string    `json:"audience"`
	Priority     int       `json:"priority"`
	Enabled      bool      `json:"enabled"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type helpCandidate struct {
	Assignment helpAssignmentDTO
	Article    helpArticleDTO
}

func normalizePath(path string) string {
	p := strings.TrimSpace(path)
	if p == "" {
		return "/"
	}
	if strings.HasPrefix(strings.ToLower(p), "http://") || strings.HasPrefix(strings.ToLower(p), "https://") {
		if u, err := url.Parse(p); err == nil && strings.TrimSpace(u.Path) != "" {
			p = u.Path
		}
	}
	if i := strings.IndexAny(p, "?#"); i >= 0 {
		p = p[:i]
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	if p == "/dashboard" {
		p = "/"
	}
	if strings.HasPrefix(p, "/dashboard/") {
		p = strings.TrimPrefix(p, "/dashboard")
	}
	if len(p) > 1 {
		p = strings.TrimSuffix(p, "/")
	}
	if p == "" {
		return "/"
	}
	return p
}

func normalizeSearchQuery(q string) string {
	s := strings.TrimSpace(q)
	if s == "" {
		return ""
	}
	low := strings.ToLower(s)
	if strings.HasPrefix(low, "http://") || strings.HasPrefix(low, "https://") || strings.HasPrefix(s, "/") {
		return normalizePath(s)
	}
	return s
}

func normalizeLocale(locale string) string {
	s := strings.TrimSpace(strings.ToLower(locale))
	if s == "" {
		return "en"
	}
	if i := strings.Index(s, "-"); i > 0 {
		s = s[:i]
	}
	if s == "ru" {
		return "ru"
	}
	return "en"
}

func matchTemplate(path, pattern string) bool {
	pp := strings.Split(strings.Trim(path, "/"), "/")
	pt := strings.Split(strings.Trim(pattern, "/"), "/")
	if len(pp) != len(pt) {
		return false
	}
	for i := range pt {
		if strings.HasPrefix(pt[i], ":") && len(pt[i]) > 1 {
			continue
		}
		if pp[i] != pt[i] {
			return false
		}
	}
	return true
}

func routeMatches(path, matchType, pattern string) bool {
	p := normalizePath(path)
	r := normalizePath(pattern)
	switch strings.TrimSpace(strings.ToLower(matchType)) {
	case "exact":
		return p == r
	case "template":
		return matchTemplate(p, r)
	case "prefix":
		return p == r || strings.HasPrefix(p, r+"/")
	case "global":
		return true
	default:
		return false
	}
}

func matchTypeRank(matchType string) int {
	switch strings.TrimSpace(strings.ToLower(matchType)) {
	case "exact":
		return 4000
	case "template":
		return 3000
	case "prefix":
		return 2000
	case "global":
		return 1000
	default:
		return 0
	}
}

func localeRank(articleLocale, requested string) int {
	al := normalizeLocale(articleLocale)
	req := normalizeLocale(requested)
	if al == req {
		return 300
	}
	if al == "en" {
		return 200
	}
	return 100
}

func sanitizeHelpHTML(html string) (string, error) {
	clean := strings.TrimSpace(html)
	lower := strings.ToLower(clean)
	if strings.Contains(lower, "<script") {
		return "", fmt.Errorf("script tags are not allowed")
	}
	if strings.Contains(lower, "javascript:") {
		return "", fmt.Errorf("javascript: URLs are not allowed")
	}
	if len(clean) > 1<<20 {
		return "", fmt.Errorf("content is too large")
	}
	return clean, nil
}

func (h *HelpContent) Resolve(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	pathname := normalizePath(r.URL.Query().Get("path"))
	locale := normalizeLocale(r.URL.Query().Get("locale"))
	audience := "user"
	if strings.EqualFold(strings.TrimSpace(p.Role), "superadmin") {
		audience = "superadmin"
	}
	resolved, found, err := h.resolve(r.Context(), pathname, audience, locale, false)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to resolve help content")
		return
	}
	if !found {
		WriteJSON(w, http.StatusOK, map[string]any{
			"data": map[string]any{
				"path":  pathname,
				"found": false,
			},
		})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"path":  pathname,
			"found": true,
			"article": map[string]any{
				"id":           resolved.Article.ID,
				"slug":         resolved.Article.Slug,
				"title":        resolved.Article.Title,
				"locale":       resolved.Article.Locale,
				"content_html": resolved.Article.ContentHTML,
				"updated_at":   resolved.Article.UpdatedAt,
			},
			"assignment": map[string]any{
				"id":            resolved.Assignment.ID,
				"match_type":    resolved.Assignment.MatchType,
				"route_pattern": resolved.Assignment.RoutePattern,
				"audience":      resolved.Assignment.Audience,
				"priority":      resolved.Assignment.Priority,
			},
		},
	})
}

func (h *HelpContent) AdminResolve(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body struct {
		Path          string `json:"path"`
		Audience      string `json:"audience"`
		Locale        string `json:"locale"`
		IncludeDrafts bool   `json:"include_drafts"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	pathname := normalizePath(body.Path)
	aud := strings.TrimSpace(strings.ToLower(body.Audience))
	if aud != "user" && aud != "superadmin" {
		aud = "user"
	}
	loc := normalizeLocale(body.Locale)
	resolved, found, err := h.resolve(r.Context(), pathname, aud, loc, body.IncludeDrafts)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to resolve help content")
		return
	}
	if !found {
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"found": false, "path": pathname}})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"found":      true,
			"path":       pathname,
			"article_id": resolved.Article.ID.String(),
			"title":      resolved.Article.Title,
			"slug":       resolved.Article.Slug,
			"locale":     resolved.Article.Locale,
			"status":     resolved.Article.Status,
			"assignment": map[string]any{
				"id":            resolved.Assignment.ID.String(),
				"match_type":    resolved.Assignment.MatchType,
				"route_pattern": resolved.Assignment.RoutePattern,
				"audience":      resolved.Assignment.Audience,
				"priority":      resolved.Assignment.Priority,
			},
		},
	})
}

func (h *HelpContent) resolve(ctx context.Context, pathname, audience, locale string, includeDrafts bool) (*helpCandidate, bool, error) {
	statusFilter := "a.status = 'published'"
	if includeDrafts {
		statusFilter = "a.status <> 'archived'"
	}
	rows, err := h.pool.Query(ctx, `
		SELECT asn.id, asn.article_id, asn.match_type, asn.route_pattern, asn.audience, asn.priority, asn.enabled, asn.created_at, asn.updated_at,
		       a.id, a.slug, a.title, a.locale, a.status, a.content_html, a.created_at, a.updated_at
		FROM help_article_assignments asn
		JOIN help_articles a ON a.id = asn.article_id
		WHERE asn.enabled = true
		  AND (
		    asn.audience = 'both'
		    OR asn.audience = $1
		    OR ($1 = 'superadmin' AND asn.audience = 'user')
		  )
		  AND (`+statusFilter+`)
	`, audience)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()

	var candidates []helpCandidate
	for rows.Next() {
		var c helpCandidate
		if err := rows.Scan(
			&c.Assignment.ID, &c.Assignment.ArticleID, &c.Assignment.MatchType, &c.Assignment.RoutePattern, &c.Assignment.Audience, &c.Assignment.Priority, &c.Assignment.Enabled, &c.Assignment.CreatedAt, &c.Assignment.UpdatedAt,
			&c.Article.ID, &c.Article.Slug, &c.Article.Title, &c.Article.Locale, &c.Article.Status, &c.Article.ContentHTML, &c.Article.CreatedAt, &c.Article.UpdatedAt,
		); err != nil {
			return nil, false, err
		}
		if routeMatches(pathname, c.Assignment.MatchType, c.Assignment.RoutePattern) {
			candidates = append(candidates, c)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(candidates) == 0 {
		return nil, false, nil
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		ri := matchTypeRank(candidates[i].Assignment.MatchType) + localeRank(candidates[i].Article.Locale, locale) + candidates[i].Assignment.Priority + len(candidates[i].Assignment.RoutePattern)
		rj := matchTypeRank(candidates[j].Assignment.MatchType) + localeRank(candidates[j].Article.Locale, locale) + candidates[j].Assignment.Priority + len(candidates[j].Assignment.RoutePattern)
		if ri != rj {
			return ri > rj
		}
		return candidates[i].Assignment.UpdatedAt.After(candidates[j].Assignment.UpdatedAt)
	})
	return &candidates[0], true, nil
}

func (h *HelpContent) AdminListArticles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	q := normalizeSearchQuery(r.URL.Query().Get("q"))
	locale := strings.TrimSpace(strings.ToLower(r.URL.Query().Get("locale")))
	status := strings.TrimSpace(strings.ToLower(r.URL.Query().Get("status")))
	rows, err := h.pool.Query(r.Context(), `
		SELECT a.id, a.slug, a.title, a.locale, a.status,
		       COALESCE((SELECT COUNT(*)::int FROM help_article_assignments x WHERE x.article_id = a.id), 0) AS assignments_count,
		       a.updated_at
		FROM help_articles a
		WHERE (
		  $1 = ''
		  OR a.slug ILIKE '%' || $1 || '%'
		  OR a.title ILIKE '%' || $1 || '%'
		  OR EXISTS (
		    SELECT 1
		    FROM help_article_assignments x
		    WHERE x.article_id = a.id AND x.route_pattern ILIKE '%' || $1 || '%'
		  )
		)
		  AND ($2 = '' OR a.locale = $2)
		  AND ($3 = '' OR a.status = $3)
		ORDER BY a.updated_at DESC
		LIMIT 500
	`, q, locale, status)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list help articles")
		return
	}
	defer rows.Close()

	out := make([]helpArticleListRowDTO, 0)
	for rows.Next() {
		var row helpArticleListRowDTO
		if err := rows.Scan(&row.ID, &row.Slug, &row.Title, &row.Locale, &row.Status, &row.AssignmentsCount, &row.UpdatedAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to parse article row")
			return
		}
		out = append(out, row)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (h *HelpContent) AdminCreateArticle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body struct {
		Slug        string `json:"slug"`
		Title       string `json:"title"`
		Locale      string `json:"locale"`
		Status      string `json:"status"`
		ContentHTML string `json:"content_html"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	slug := strings.TrimSpace(strings.ToLower(body.Slug))
	title := strings.TrimSpace(body.Title)
	locale := normalizeLocale(body.Locale)
	status := strings.TrimSpace(strings.ToLower(body.Status))
	if status == "" {
		status = "draft"
	}
	if status != "draft" && status != "published" && status != "archived" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "status must be draft, published, or archived")
		return
	}
	if slug == "" || title == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "slug and title are required")
		return
	}
	contentHTML, err := sanitizeHelpHTML(body.ContentHTML)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	var id uuid.UUID
	err = h.pool.QueryRow(r.Context(), `
		INSERT INTO help_articles (slug, title, locale, status, content_html, updated_at)
		VALUES ($1, $2, $3, $4, $5, now())
		RETURNING id
	`, slug, title, locale, status, contentHTML).Scan(&id)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "could not create article (slug may already exist)")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

func (h *HelpContent) AdminGetArticle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	articleID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var a helpArticleDTO
	err = h.pool.QueryRow(r.Context(), `
		SELECT id, slug, title, locale, status, content_html, created_at, updated_at
		FROM help_articles
		WHERE id = $1
	`, articleID).Scan(&a.ID, &a.Slug, &a.Title, &a.Locale, &a.Status, &a.ContentHTML, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "help article not found")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": a})
}

func (h *HelpContent) AdminPatchArticle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	articleID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body struct {
		Slug        *string `json:"slug"`
		Title       *string `json:"title"`
		Locale      *string `json:"locale"`
		Status      *string `json:"status"`
		ContentHTML *string `json:"content_html"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	var current helpArticleDTO
	if err := h.pool.QueryRow(r.Context(), `
		SELECT id, slug, title, locale, status, content_html, created_at, updated_at
		FROM help_articles
		WHERE id = $1
	`, articleID).Scan(&current.ID, &current.Slug, &current.Title, &current.Locale, &current.Status, &current.ContentHTML, &current.CreatedAt, &current.UpdatedAt); err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "help article not found")
		return
	}
	if body.Slug != nil {
		current.Slug = strings.TrimSpace(strings.ToLower(*body.Slug))
	}
	if body.Title != nil {
		current.Title = strings.TrimSpace(*body.Title)
	}
	if body.Locale != nil {
		current.Locale = normalizeLocale(*body.Locale)
	}
	if body.Status != nil {
		current.Status = strings.TrimSpace(strings.ToLower(*body.Status))
	}
	if body.ContentHTML != nil {
		clean, err := sanitizeHelpHTML(*body.ContentHTML)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		current.ContentHTML = clean
	}
	if current.Slug == "" || current.Title == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "slug and title are required")
		return
	}
	if current.Status != "draft" && current.Status != "published" && current.Status != "archived" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "status must be draft, published, or archived")
		return
	}
	if _, err := h.pool.Exec(r.Context(), `
		UPDATE help_articles
		SET slug = $2, title = $3, locale = $4, status = $5, content_html = $6, updated_at = now()
		WHERE id = $1
	`, articleID, current.Slug, current.Title, current.Locale, current.Status, current.ContentHTML); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "could not update article (slug may already exist)")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (h *HelpContent) AdminDeleteArticle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	articleID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	tag, err := h.pool.Exec(r.Context(), `DELETE FROM help_articles WHERE id = $1`, articleID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to delete article")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "help article not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HelpContent) AdminListAssignments(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	articleID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, article_id, match_type, route_pattern, audience, priority, enabled, created_at, updated_at
		FROM help_article_assignments
		WHERE article_id = $1
		ORDER BY priority DESC, updated_at DESC
	`, articleID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list assignments")
		return
	}
	defer rows.Close()
	out := make([]helpAssignmentDTO, 0)
	for rows.Next() {
		var row helpAssignmentDTO
		if err := rows.Scan(&row.ID, &row.ArticleID, &row.MatchType, &row.RoutePattern, &row.Audience, &row.Priority, &row.Enabled, &row.CreatedAt, &row.UpdatedAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to parse assignment row")
			return
		}
		out = append(out, row)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (h *HelpContent) AdminCreateAssignment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	articleID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body struct {
		MatchType    string `json:"match_type"`
		RoutePattern string `json:"route_pattern"`
		Audience     string `json:"audience"`
		Priority     int    `json:"priority"`
		Enabled      *bool  `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	mt := strings.TrimSpace(strings.ToLower(body.MatchType))
	aud := strings.TrimSpace(strings.ToLower(body.Audience))
	if aud == "" {
		aud = "both"
	}
	pattern := normalizePath(body.RoutePattern)
	if pattern == "/" && mt != "global" && strings.TrimSpace(body.RoutePattern) == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "route_pattern is required")
		return
	}
	if mt != "exact" && mt != "template" && mt != "prefix" && mt != "global" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "match_type must be exact, template, prefix, or global")
		return
	}
	if aud != "user" && aud != "superadmin" && aud != "both" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "audience must be user, superadmin, or both")
		return
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	var assignmentID uuid.UUID
	if err := h.pool.QueryRow(r.Context(), `
		INSERT INTO help_article_assignments (article_id, match_type, route_pattern, audience, priority, enabled, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, now())
		RETURNING id
	`, articleID, mt, pattern, aud, body.Priority, enabled).Scan(&assignmentID); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "could not create assignment")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": assignmentID.String()}})
}

func (h *HelpContent) AdminPatchAssignment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	assignmentID, err := uuid.Parse(chi.URLParam(r, "assignmentId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid assignment id")
		return
	}
	var body struct {
		MatchType    *string `json:"match_type"`
		RoutePattern *string `json:"route_pattern"`
		Audience     *string `json:"audience"`
		Priority     *int    `json:"priority"`
		Enabled      *bool   `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	var cur helpAssignmentDTO
	if err := h.pool.QueryRow(r.Context(), `
		SELECT id, article_id, match_type, route_pattern, audience, priority, enabled, created_at, updated_at
		FROM help_article_assignments
		WHERE id = $1
	`, assignmentID).Scan(&cur.ID, &cur.ArticleID, &cur.MatchType, &cur.RoutePattern, &cur.Audience, &cur.Priority, &cur.Enabled, &cur.CreatedAt, &cur.UpdatedAt); err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "assignment not found")
		return
	}
	if body.MatchType != nil {
		cur.MatchType = strings.TrimSpace(strings.ToLower(*body.MatchType))
	}
	if body.RoutePattern != nil {
		cur.RoutePattern = normalizePath(*body.RoutePattern)
	}
	if body.Audience != nil {
		cur.Audience = strings.TrimSpace(strings.ToLower(*body.Audience))
	}
	if body.Priority != nil {
		cur.Priority = *body.Priority
	}
	if body.Enabled != nil {
		cur.Enabled = *body.Enabled
	}
	if cur.MatchType != "exact" && cur.MatchType != "template" && cur.MatchType != "prefix" && cur.MatchType != "global" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "match_type must be exact, template, prefix, or global")
		return
	}
	if cur.Audience != "user" && cur.Audience != "superadmin" && cur.Audience != "both" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "audience must be user, superadmin, or both")
		return
	}
	if _, err := h.pool.Exec(r.Context(), `
		UPDATE help_article_assignments
		SET match_type = $2, route_pattern = $3, audience = $4, priority = $5, enabled = $6, updated_at = now()
		WHERE id = $1
	`, assignmentID, cur.MatchType, cur.RoutePattern, cur.Audience, cur.Priority, cur.Enabled); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to update assignment")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (h *HelpContent) AdminDeleteAssignment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	assignmentID, err := uuid.Parse(chi.URLParam(r, "assignmentId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid assignment id")
		return
	}
	tag, err := h.pool.Exec(r.Context(), `DELETE FROM help_article_assignments WHERE id = $1`, assignmentID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to delete assignment")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "assignment not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

const maxHelpAssetBytes = 10 << 20 // 10MB

// AdminUploadAsset stores one image for help articles and returns a stable URL.
func (h *HelpContent) AdminUploadAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if h.obj == nil || !h.obj.IsActive(r.Context()) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "object storage is not configured")
		return
	}
	if err := r.ParseMultipartForm(maxHelpAssetBytes + (1 << 20)); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_BODY", "invalid multipart body")
		return
	}
	f, hdr, err := r.FormFile("file")
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "file is required")
		return
	}
	defer f.Close()
	body, err := io.ReadAll(io.LimitReader(f, maxHelpAssetBytes+1))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_BODY", "could not read upload")
		return
	}
	if len(body) == 0 || len(body) > maxHelpAssetBytes {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "image must be between 1 byte and 10MB")
		return
	}
	name := filepath.Base(strings.TrimSpace(hdr.Filename))
	if name == "" || name == "." {
		name = "image.bin"
	}
	contentType := strings.TrimSpace(hdr.Header.Get("Content-Type"))
	if contentType == "" {
		contentType = http.DetectContentType(body)
	}
	ct := strings.ToLower(contentType)
	if !strings.HasPrefix(ct, "image/") {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "only image uploads are allowed")
		return
	}
	safeName := strings.ReplaceAll(name, " ", "_")
	objectKey := fmt.Sprintf("help-assets/%s/%s", uuid.New().String(), safeName)
	if err := h.obj.Put(r.Context(), objectKey, contentType, body); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not upload image to object storage")
		return
	}
	var assetID uuid.UUID
	if err := h.pool.QueryRow(r.Context(), `
		INSERT INTO help_assets (object_key, mime_type, byte_size)
		VALUES ($1, $2, $3)
		RETURNING id
	`, objectKey, contentType, int64(len(body))).Scan(&assetID); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save image metadata")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"id":        assetID.String(),
			"url":       "/api/v1/help/assets/" + assetID.String(),
			"mime_type": contentType,
			"byte_size": len(body),
		},
	})
}

// AssetGet serves help image bytes by asset id.
func (h *HelpContent) AssetGet(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if h.obj == nil || !h.obj.IsActive(r.Context()) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "asset not found")
		return
	}
	assetID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid asset id")
		return
	}
	var objectKey, mimeType string
	if err := h.pool.QueryRow(r.Context(), `
		SELECT object_key, mime_type
		FROM help_assets
		WHERE id = $1
	`, assetID).Scan(&objectKey, &mimeType); err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "asset not found")
		return
	}
	body, err := h.obj.GetObject(r.Context(), objectKey)
	if err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "asset not found")
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

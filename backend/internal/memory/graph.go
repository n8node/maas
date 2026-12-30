package memory

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/platformsettings"
)

const (
	graphInstanceExtractPromptMinRunes = 32
	graphInstanceExtractPromptMaxRunes = 100_000
)

func graphInstancePromptFlagTruthy(v any) bool {
	if v == nil {
		return false
	}
	switch x := v.(type) {
	case bool:
		return x
	case string:
		s := strings.ToLower(strings.TrimSpace(x))
		return s == "true" || s == "1" || s == "yes" || s == "on"
	case float64:
		return x != 0
	case int:
		return x != 0
	case int64:
		return x != 0
	default:
		return false
	}
}

func normalizeGraphInstanceConfig(cfg map[string]any) (map[string]any, error) {
	out := cloneMapAny(cfg)
	var ext map[string]any
	if raw, ok := out["extraction"]; ok && raw != nil {
		m, ok := raw.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("extraction must be an object")
		}
		ext = cloneMapAny(m)
	} else {
		ext = map[string]any{}
	}
	useCustom := false
	if v, ok := ext["use_custom_system_prompt"]; ok {
		useCustom = graphInstancePromptFlagTruthy(v)
	}
	prompt := ""
	if v, ok := ext["system_prompt"]; ok && v != nil {
		prompt = strings.TrimSpace(fmt.Sprint(v))
	}
	if useCustom {
		n := len([]rune(prompt))
		if n < graphInstanceExtractPromptMinRunes {
			return nil, fmt.Errorf("extraction.system_prompt must be at least %d characters when use_custom_system_prompt is true", graphInstanceExtractPromptMinRunes)
		}
		if n > graphInstanceExtractPromptMaxRunes {
			return nil, fmt.Errorf("extraction.system_prompt is too long")
		}
	}
	ext["use_custom_system_prompt"] = useCustom
	ext["system_prompt"] = prompt
	out["extraction"] = ext
	return out, nil
}

// PlatformGraphExtractPrompt exposes the read-only platform graph ingest prompt for dashboard transparency.
func (s *Service) PlatformGraphExtractPrompt(ctx context.Context) (effective string, builtInDefault string) {
	return platformsettings.ResolveGraphExtractSystemPrompt(ctx, s.pool), platformsettings.DefaultGraphExtractSystemPrompt
}

func graphConfigAutoExtract(cfg map[string]any) bool {
	if cfg == nil {
		return true
	}
	if v, ok := cfg["auto_extract"]; ok {
		return cfgTruthyAutoExtract(v)
	}
	if m, ok := cfg["extraction"].(map[string]any); ok {
		if v, ok := m["auto"]; ok {
			return cfgTruthyAutoExtract(v)
		}
	}
	return true
}

type graphLLMOut struct {
	Entities []struct {
		Name        string `json:"name"`
		EntityType  string `json:"entity_type"`
		Description string `json:"description"`
	} `json:"entities"`
	Relations []struct {
		FromName     string `json:"from_name"`
		ToName       string `json:"to_name"`
		RelationType string `json:"relation_type"`
	} `json:"relations"`
}

func parseGraphExtractJSON(raw string) (graphLLMOut, error) {
	raw = stripMarkdownFences(raw)
	var out graphLLMOut
	if err := json.Unmarshal([]byte(raw), &out); err == nil {
		return out, nil
	}
	var wrap struct {
		Data *graphLLMOut `json:"data"`
	}
	if err := json.Unmarshal([]byte(raw), &wrap); err == nil && wrap.Data != nil {
		return *wrap.Data, nil
	}
	i := strings.Index(raw, "{")
	j := strings.LastIndex(raw, "}")
	if i >= 0 && j > i {
		s := raw[i : j+1]
		if err := json.Unmarshal([]byte(s), &out); err == nil {
			return out, nil
		}
	}
	return out, fmt.Errorf("could not parse graph extraction JSON")
}

func normGraphEntityType(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" {
		return "entity"
	}
	return s
}

func normGraphRelationType(s string) string {
	s = strings.ToLower(strings.TrimSpace(strings.ReplaceAll(s, " ", "_")))
	if s == "" {
		return "related_to"
	}
	return s
}

func (s *Service) graphLLMExtract(ctx context.Context, userID uuid.UUID, plainText string, system string) (graphLLMOut, int64, error) {
	var empty graphLLMOut
	chat := s.chatForRole(ctx, userID, "extraction")
	if chat == nil || len(strings.TrimSpace(plainText)) == 0 {
		return empty, 0, fmt.Errorf("chat not configured")
	}
	system = strings.TrimSpace(system)
	if system == "" {
		system = platformsettings.DefaultGraphExtractSystemPrompt
	}
	user := "Text:\n" + plainText
	if len(user) > 12000 {
		user = user[:12000] + "…"
	}
	override := s.chatOverrideForLLMRole(ctx, userID, "extraction")
	var outStr string
	var usage openrouter.ChatUsage
	var err error
	if strings.TrimSpace(override) != "" {
		outStr, usage, err = chat.CompleteWithModel(ctx, override, system, user)
	} else {
		outStr, usage, err = chat.Complete(ctx, system, user)
	}
	if err != nil {
		return empty, 0, err
	}
	tok := usage.TotalTokens
	if tok < 1 {
		tok = 1
	}
	parsed, err := parseGraphExtractJSON(outStr)
	if err != nil {
		return empty, tok, err
	}
	return parsed, tok, nil
}

func (s *Service) ingestGraph(ctx context.Context, userID, instanceID uuid.UUID, inst *models.MemoryInstance, in IngestInput) (*IngestResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrEmptyContent
	}
	label := strings.TrimSpace(in.SourceLabel)
	if label == "" {
		label = "ingest"
	}
	excerpt := truncStr(text, 800)

	var userScope *string
	if in.UserScope != nil && strings.TrimSpace(*in.UserScope) != "" {
		v := strings.TrimSpace(*in.UserScope)
		userScope = &v
	}

	totalTok := estimateTokens(text)
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)

	auto := graphConfigAutoExtract(inst.Config)
	extractSystem := platformsettings.ResolveGraphExtractSystemPromptForInstance(ctx, s.pool, inst.Config)
	var llm graphLLMOut
	var llmTok int64
	var note string
	var llmErr error
	if auto && s.chatForUser(ctx, userID) != nil {
		llm, llmTok, llmErr = s.graphLLMExtract(ctx, userID, text, extractSystem)
		if llmErr != nil {
			note = "extraction skipped: " + humanShortErr(llmErr)
		}
		totalTok += llmTok
	} else if !auto {
		note = "auto_extract disabled in instance config"
	} else {
		note = "LLM not configured on server — fallback entity only"
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	nameToID := make(map[string]uuid.UUID)
	entAdded := 0
	relAdded := 0

	addEntity := func(name, etype, desc string, conf float64, st string) (uuid.UUID, bool, error) {
		name = strings.TrimSpace(name)
		if name == "" {
			return uuid.Nil, false, errors.New("empty name")
		}
		key := strings.ToLower(name)
		if id, ok := nameToID[key]; ok {
			if strings.TrimSpace(desc) != "" {
				_, _ = tx.Exec(ctx, `
					UPDATE graph_entities SET description = CASE WHEN length(trim(description)) < length($2::text) THEN $2 ELSE description END,
					  confidence = GREATEST(confidence, $3::real), updated_at = now()
					WHERE id = $1`, id, strings.TrimSpace(desc), conf)
			}
			return id, false, nil
		}
		etype = normGraphEntityType(etype)
		if conf < 0.2 {
			conf = 0.2
		}
		if conf > 1 {
			conf = 1
		}
		var existing uuid.UUID
		qerr := tx.QueryRow(ctx, `
			SELECT id FROM graph_entities
			WHERE instance_id = $1 AND lower(trim(name)) = lower(trim($2::text))
			  AND (user_scope IS NOT DISTINCT FROM $3)
			LIMIT 1`,
			instanceID, name, userScope).Scan(&existing)
		if qerr == nil {
			nameToID[key] = existing
			if strings.TrimSpace(desc) != "" {
				_, _ = tx.Exec(ctx, `
					UPDATE graph_entities SET description = CASE WHEN length(trim(description)) < length($3::text) THEN $3 ELSE description END,
					  confidence = GREATEST(confidence, $4::real), updated_at = now()
					WHERE id = $1 AND instance_id = $2`, existing, instanceID, strings.TrimSpace(desc), conf)
			}
			return existing, false, nil
		}
		if qerr != nil && !errors.Is(qerr, pgx.ErrNoRows) {
			return uuid.Nil, false, qerr
		}
		var eid uuid.UUID
		err := tx.QueryRow(ctx, `
			INSERT INTO graph_entities (instance_id, user_scope, name, entity_type, description, source_label, source_excerpt, confidence, state)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			RETURNING id`,
			instanceID, userScope, name, etype, strings.TrimSpace(desc), label, excerpt, conf, st,
		).Scan(&eid)
		if err != nil {
			return uuid.Nil, false, err
		}
		nameToID[key] = eid
		return eid, true, nil
	}

	if llmErr == nil && len(llm.Entities)+len(llm.Relations) > 0 {
		for _, e := range llm.Entities {
			n := strings.TrimSpace(e.Name)
			if n == "" {
				continue
			}
			st := "active"
			conf := 0.78
			_, created, err := addEntity(n, e.EntityType, e.Description, conf, st)
			if err != nil {
				continue
			}
			if created {
				entAdded++
			}
		}
		for _, r := range llm.Relations {
			fn := strings.TrimSpace(r.FromName)
			tn := strings.TrimSpace(r.ToName)
			rt := normGraphRelationType(r.RelationType)
			if fn == "" || tn == "" || fn == tn {
				continue
			}
			fid, ok1 := nameToID[strings.ToLower(fn)]
			tid, ok2 := nameToID[strings.ToLower(tn)]
			if !ok1 || !ok2 {
				_, _ = tx.Exec(ctx, `
					INSERT INTO graph_repair_queue (instance_id, entity_id, relation_id, reason, priority, status)
					VALUES ($1, NULL, NULL, $2, 'medium', 'open')`,
					instanceID, fmt.Sprintf("relation skipped — missing endpoint: %s -[%s]-> %s", fn, rt, tn))
				continue
			}
			relConf := float64(0.72)
			var rid uuid.UUID
			err := tx.QueryRow(ctx, `
				INSERT INTO graph_relations (instance_id, from_entity_id, to_entity_id, relation_type, source_excerpt, confidence, state)
				VALUES ($1, $2, $3, $4, $5, $6, 'active')
				ON CONFLICT DO NOTHING
				RETURNING id`,
				instanceID, fid, tid, rt, excerpt, relConf).Scan(&rid)
			if err == nil {
				relAdded++
				if relConf < 0.55 {
					_, _ = tx.Exec(ctx, `
						INSERT INTO graph_repair_queue (instance_id, entity_id, relation_id, reason, priority, status)
						VALUES ($1, NULL, $2, $3, 'low', 'open')`,
						instanceID, rid, "low confidence relation from extraction")
				}
			} else if !errors.Is(err, pgx.ErrNoRows) {
				continue
			}
		}
	} else {
		fallbackName := truncStr(text, 64)
		if utf8.RuneCountInString(fallbackName) > 48 {
			r := []rune(fallbackName)
			fallbackName = string(r[:48]) + "…"
		}
		if strings.TrimSpace(fallbackName) == "" {
			fallbackName = "note"
		}
		_, created, err := addEntity(fallbackName, "note", text, 0.5, "weak")
		if err != nil {
			return nil, err
		}
		if created {
			entAdded = 1
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	baseTok := estimateTokens(text)
	instPtr := instanceID
	var graphBillLines []billing.UsageSplitLine
	if llmTok > 0 {
		graphBillLines = append(graphBillLines, billing.UsageSplitLine{Operation: "sgr_extraction", Tokens: llmTok})
	}
	if baseTok > 0 {
		graphBillLines = append(graphBillLines, billing.UsageSplitLine{Operation: "graph_index", Tokens: baseTok})
	}
	if err := s.billPlatformTokensSplit(ctx, userID, &instPtr, "graph", graphBillLines); err != nil {
		return nil, err
	}

	return &IngestResult{
		TokensConsumed:      totalTok,
		GraphEntitiesAdded:  entAdded,
		GraphRelationsAdded: relAdded,
		GraphExtractionNote: note,
	}, nil
}

// queryGraph runs keyword search over entities + relation context and optional synthesis.
func (s *Service) queryGraph(ctx context.Context, userID, instanceID uuid.UUID, in QueryInput) (*QueryResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	q := strings.TrimSpace(in.Query)
	if q == "" {
		return nil, ErrEmptyQuery
	}
	topK := in.TopK
	if topK < 1 {
		topK = 8
	}
	if topK > 24 {
		topK = 24
	}

	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
	tokCost := int64(120 + utf8.RuneCountInString(q)/4)
	if tokCost < 60 {
		tokCost = 60
	}
	qInstPtr := instanceID
	if err := s.billPlatformTokens(ctx, userID, tokCost, &billing.UsageLedger{
		Operation:  "memory_query",
		InstanceID: &qInstPtr,
		MemoryType: "graph",
	}); err != nil {
		return nil, err
	}

	pattern := "%" + strings.TrimSpace(strings.ToLower(q)) + "%"
	rows, err := s.pool.Query(ctx, `
		SELECT id::text, name, description, confidence
		FROM graph_entities
		WHERE instance_id = $1 AND state = 'active'
		  AND ($2::text IS NULL OR user_scope IS NULL OR user_scope = $2)
		  AND (
			lower(name) LIKE $3 OR lower(description) LIKE $3 OR lower(coalesce(source_label,'')) LIKE $3
		  )
		ORDER BY confidence DESC, length(description) DESC
		LIMIT $4`,
		instanceID, in.UserScope, pattern, topK)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var cites []Citation
	for rows.Next() {
		var id, name, desc string
		var conf float32
		if err := rows.Scan(&id, &name, &desc, &conf); err != nil {
			return nil, err
		}
		snippet := strings.TrimSpace(name + ": " + desc)
		if len([]rune(snippet)) > 400 {
			snippet = string([]rune(snippet)[:400]) + "…"
		}
		cites = append(cites, Citation{ChunkID: id, Snippet: snippet, Score: conf})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(cites) == 0 {
		return &QueryResult{
			Message:    "No matching entities in this graph. Try ingest with richer text or broaden the query.",
			Citations:  nil,
			TokensUsed: tokCost,
		}, nil
	}

	for i := range cites {
		var b strings.Builder
		edgeRows, eErr := s.pool.Query(ctx, `
			SELECT r.relation_type, e2.name
			FROM graph_relations r
			JOIN graph_entities e2 ON e2.id = r.to_entity_id
			WHERE r.from_entity_id = $1::uuid AND r.state = 'active'
			LIMIT 8`, cites[i].ChunkID)
		if eErr == nil {
			first := true
			for edgeRows.Next() {
				var rt, ename string
				if edgeRows.Scan(&rt, &ename) != nil {
					continue
				}
				if first {
					b.WriteString("\nOutgoing: ")
					first = false
				} else {
					b.WriteString("; ")
				}
				lbl := cites[i].Snippet
				if idx := strings.Index(lbl, ":"); idx > 0 {
					lbl = strings.TrimSpace(lbl[:idx])
				}
				if len([]rune(lbl)) > 28 {
					lbl = string([]rune(lbl)[:28]) + "…"
				}
				fmt.Fprintf(&b, "%s —[%s]→ %s", lbl, rt, ename)
			}
			edgeRows.Close()
		}
		if b.Len() > 0 {
			sn := cites[i].Snippet + b.String()
			if len([]rune(sn)) > 900 {
				sn = string([]rune(sn)[:900]) + "…"
			}
			cites[i].Snippet = sn
		}
	}

	totalTok := tokCost
	msg := "Graph entities matching your query (see citations for entity ids and local relations)."
	synth := false
	wantSynth := in.Synthesize == nil || (in.Synthesize != nil && *in.Synthesize)
	if wantSynth && s.chatForUser(ctx, userID) != nil && len(cites) > 0 {
		ans, synthTok, sErr := s.ragSynthesizeAnswer(ctx, userID, instanceID, q, cites, "graph")
		if sErr == nil && ans != "" {
			msg = ans
			synth = true
			totalTok += synthTok
		}
	}

	return &QueryResult{
		Message:     msg,
		Citations:   cites,
		TokensUsed:  totalTok,
		Synthesized: synth,
	}, nil
}

// GraphStats is returned for GET .../graph/stats.
type GraphStats struct {
	EntitiesCount    int     `json:"entities_count"`
	RelationsCount   int     `json:"relations_count"`
	RepairOpenCount  int     `json:"repair_open_count"`
	AvgConfidence    float64 `json:"avg_confidence"`
	DisputedCount    int     `json:"disputed_count"`
	EntityTypesCount int     `json:"entity_types_count"`
}

// GraphStats returns aggregate metrics for a graph instance.
func (s *Service) GraphStats(ctx context.Context, userID, instanceID uuid.UUID) (*GraphStats, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	var st GraphStats
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM graph_entities WHERE instance_id = $1 AND state != 'archived'`, instanceID).Scan(&st.EntitiesCount)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM graph_relations WHERE instance_id = $1 AND state != 'archived'`, instanceID).Scan(&st.RelationsCount)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM graph_repair_queue WHERE instance_id = $1 AND status = 'open'`, instanceID).Scan(&st.RepairOpenCount)
	_ = s.pool.QueryRow(ctx, `
		SELECT COALESCE(AVG(confidence), 0) FROM graph_entities WHERE instance_id = $1 AND state = 'active'`, instanceID).Scan(&st.AvgConfidence)
	var d1, d2 int
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM graph_entities WHERE instance_id = $1 AND state = 'disputed'`, instanceID).Scan(&d1)
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM graph_relations WHERE instance_id = $1 AND state = 'disputed'`, instanceID).Scan(&d2)
	st.DisputedCount = d1 + d2
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(DISTINCT entity_type) FROM graph_entities WHERE instance_id = $1`, instanceID).Scan(&st.EntityTypesCount)
	return &st, nil
}

// GraphEntityRow is a single entity for list API.
type GraphEntityRow struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	EntityType    string  `json:"entity_type"`
	Description   string  `json:"description"`
	Confidence    float64 `json:"confidence"`
	State         string  `json:"state"`
	RelationCount int     `json:"relation_count"`
}

func (s *Service) GraphPatchEntity(ctx context.Context, userID, instanceID, entityID uuid.UUID, description string) error {
	if err := requireOrganizationManagement(ctx); err != nil {
		return err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return err
	}
	if inst.MemoryType != "graph" {
		return ErrInvalidType
	}
	tag, err := s.pool.Exec(ctx, `UPDATE graph_entities SET description=$3, updated_at=now() WHERE instance_id=$1 AND id=$2 AND state <> 'archived'`, instanceID, entityID, strings.TrimSpace(description))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Service) GraphArchiveEntity(ctx context.Context, userID, instanceID, entityID uuid.UUID) error {
	if err := requireOrganizationManagement(ctx); err != nil {
		return err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return err
	}
	if inst.MemoryType != "graph" {
		return ErrInvalidType
	}
	tag, err := s.pool.Exec(ctx, `UPDATE graph_entities SET state='archived', updated_at=now() WHERE instance_id=$1 AND id=$2 AND state <> 'archived'`, instanceID, entityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// GraphListEntities returns entities with outgoing relation counts.
func (s *Service) GraphListEntities(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]GraphEntityRow, error) {
	if limit < 1 || limit > 500 {
		limit = 100
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	rows, err := s.pool.Query(ctx, `
		SELECT e.id::text, e.name, e.entity_type, e.description, e.confidence::float8, e.state,
		  (SELECT COUNT(*) FROM graph_relations r WHERE r.from_entity_id = e.id AND r.state = 'active')
		FROM graph_entities e
		WHERE e.instance_id = $1 AND e.state != 'archived'
		ORDER BY e.updated_at DESC
		LIMIT $2`, instanceID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []GraphEntityRow
	for rows.Next() {
		var r GraphEntityRow
		if err := rows.Scan(&r.ID, &r.Name, &r.EntityType, &r.Description, &r.Confidence, &r.State, &r.RelationCount); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GraphRelationRow for list API.
type GraphRelationRow struct {
	ID           string  `json:"id"`
	FromID       string  `json:"from_entity_id"`
	FromName     string  `json:"from_name"`
	ToID         string  `json:"to_entity_id"`
	ToName       string  `json:"to_name"`
	RelationType string  `json:"relation_type"`
	Confidence   float64 `json:"confidence"`
	State        string  `json:"state"`
}

func (s *Service) GraphListRelations(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]GraphRelationRow, error) {
	if limit < 1 || limit > 500 {
		limit = 200
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	rows, err := s.pool.Query(ctx, `
		SELECT r.id::text, r.from_entity_id::text, ef.name, r.to_entity_id::text, et.name, r.relation_type, r.confidence::float8, r.state
		FROM graph_relations r
		JOIN graph_entities ef ON ef.id = r.from_entity_id
		JOIN graph_entities et ON et.id = r.to_entity_id
		WHERE r.instance_id = $1 AND r.state != 'archived'
		ORDER BY r.created_at DESC
		LIMIT $2`, instanceID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []GraphRelationRow
	for rows.Next() {
		var r GraphRelationRow
		if err := rows.Scan(&r.ID, &r.FromID, &r.FromName, &r.ToID, &r.ToName, &r.RelationType, &r.Confidence, &r.State); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GraphRepairRow for repair queue API.
type GraphRepairRow struct {
	ID         string  `json:"id"`
	Reason     string  `json:"reason"`
	Priority   string  `json:"priority"`
	Status     string  `json:"status"`
	EntityID   *string `json:"entity_id,omitempty"`
	RelationID *string `json:"relation_id,omitempty"`
	CreatedAt  string  `json:"created_at"`
}

func (s *Service) GraphListRepair(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]GraphRepairRow, error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id::text, reason, priority, status,
		  CASE WHEN entity_id IS NULL THEN NULL ELSE entity_id::text END,
		  CASE WHEN relation_id IS NULL THEN NULL ELSE relation_id::text END,
		  created_at::text
		FROM graph_repair_queue
		WHERE instance_id = $1 AND status = 'open'
		ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at DESC
		LIMIT $2`, instanceID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []GraphRepairRow
	for rows.Next() {
		var r GraphRepairRow
		var entID, relID sql.NullString
		if err := rows.Scan(&r.ID, &r.Reason, &r.Priority, &r.Status, &entID, &relID, &r.CreatedAt); err != nil {
			return nil, err
		}
		if entID.Valid {
			v := entID.String
			r.EntityID = &v
		}
		if relID.Valid {
			v := relID.String
			r.RelationID = &v
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GraphTraverseInput selects BFS expansion from an entity id or name.
type GraphTraverseInput struct {
	StartEntityID *uuid.UUID
	StartName     string
	Depth         int
	UserScope     *string
}

// GraphTraverseEdge is one hop in traverse results.
type GraphTraverseEdge struct {
	FromID       string  `json:"from_entity_id"`
	FromName     string  `json:"from_name"`
	RelationType string  `json:"relation_type"`
	ToID         string  `json:"to_entity_id"`
	ToName       string  `json:"to_name"`
	Confidence   float64 `json:"confidence"`
}

// GraphTraverseResult is the response for POST .../graph/traverse.
type GraphTraverseResult struct {
	StartEntityID   string              `json:"start_entity_id"`
	StartEntityName string              `json:"start_entity_name"`
	Depth           int                 `json:"depth"`
	Edges           []GraphTraverseEdge `json:"edges"`
	EntitiesVisited int                 `json:"entities_visited"`
}

func (s *Service) GraphTraverse(ctx context.Context, userID, instanceID uuid.UUID, in GraphTraverseInput) (*GraphTraverseResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "graph" {
		return nil, ErrInvalidType
	}
	depth := in.Depth
	if depth < 1 {
		depth = 2
	}
	if depth > 5 {
		depth = 5
	}

	var startID uuid.UUID
	var startName string
	if in.StartEntityID != nil && *in.StartEntityID != uuid.Nil {
		var nm string
		err := s.pool.QueryRow(ctx, `
			SELECT id, name FROM graph_entities
			WHERE instance_id = $1 AND id = $2 AND state = 'active'
			  AND ($3::text IS NULL OR user_scope IS NULL OR user_scope = $3)`,
			instanceID, *in.StartEntityID, in.UserScope).Scan(&startID, &nm)
		if err != nil {
			return nil, fmt.Errorf("start entity not found")
		}
		startName = nm
	} else if strings.TrimSpace(in.StartName) != "" {
		err := s.pool.QueryRow(ctx, `
			SELECT id, name FROM graph_entities
			WHERE instance_id = $1 AND state = 'active' AND lower(name) = lower(trim($2::text))
			  AND ($3::text IS NULL OR user_scope IS NULL OR user_scope = $3)
			ORDER BY confidence DESC
			LIMIT 1`,
			instanceID, strings.TrimSpace(in.StartName), in.UserScope).Scan(&startID, &startName)
		if err != nil {
			return nil, fmt.Errorf("no entity matches start name")
		}
	} else {
		return nil, fmt.Errorf("start_entity_id or start_name required")
	}

	visited := map[uuid.UUID]bool{startID: true}
	frontier := []uuid.UUID{startID}
	var allEdges []GraphTraverseEdge
	for d := 0; d < depth; d++ {
		nextFrontier := make([]uuid.UUID, 0)
		for _, eid := range frontier {
			rows, err := s.pool.Query(ctx, `
				SELECT r.from_entity_id::text, ef.name, r.relation_type, r.to_entity_id::text, et.name, r.confidence::float8
				FROM graph_relations r
				JOIN graph_entities ef ON ef.id = r.from_entity_id
				JOIN graph_entities et ON et.id = r.to_entity_id
				WHERE r.from_entity_id = $1 AND r.instance_id = $2 AND r.state = 'active'`,
				eid, instanceID)
			if err != nil {
				return nil, err
			}
			for rows.Next() {
				var ge GraphTraverseEdge
				if err := rows.Scan(&ge.FromID, &ge.FromName, &ge.RelationType, &ge.ToID, &ge.ToName, &ge.Confidence); err != nil {
					rows.Close()
					return nil, err
				}
				allEdges = append(allEdges, ge)
				tid, _ := uuid.Parse(ge.ToID)
				if !visited[tid] {
					visited[tid] = true
					nextFrontier = append(nextFrontier, tid)
				}
			}
			rows.Close()
		}
		frontier = nextFrontier
		if len(frontier) == 0 {
			break
		}
	}

	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
	tok := int64(25 + depth*15)
	instPtr := instanceID
	if err := s.billPlatformTokens(ctx, userID, tok, &billing.UsageLedger{
		Operation:  "memory_query",
		InstanceID: &instPtr,
		MemoryType: "graph",
	}); err != nil {
		return nil, err
	}

	return &GraphTraverseResult{
		StartEntityID:   startID.String(),
		StartEntityName: startName,
		Depth:           depth,
		Edges:           allEdges,
		EntitiesVisited: len(visited),
	}, nil
}

package agent

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/google/uuid"
)

const (
	episodeCaptureAutoBalanced = "auto_balanced"
	episodeCaptureMainOnly     = "main_only"
	episodeCaptureAllTurns     = "all_turns"
	episodeCaptureUserStarred  = "user_starred"
)

type episodeCaptureConfig struct {
	Mode           string
	PersonalPrompt string
	PersonalPolicy map[string]any
}

type episodeSignalScores struct {
	Decision   float64
	Preference float64
	Constraint float64
	Continuity float64
	Novelty    float64
	Redundancy float64
	SmallTalk  float64
	Total      float64
}

func normalizeCaptureMode(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case episodeCaptureMainOnly:
		return episodeCaptureMainOnly
	case episodeCaptureAllTurns:
		return episodeCaptureAllTurns
	case episodeCaptureUserStarred:
		return episodeCaptureUserStarred
	default:
		return episodeCaptureAutoBalanced
	}
}

func (s *Service) getInstanceConfig(ctx context.Context, userID, instanceID uuid.UUID) (map[string]any, error) {
	var raw []byte
	if err := s.pool.QueryRow(ctx, `SELECT config FROM memory_instances WHERE id = $1 AND user_id = $2`, instanceID, userID).Scan(&raw); err != nil {
		return nil, err
	}
	var cfg map[string]any
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return map[string]any{}, nil
	}
	return cfg, nil
}

func readEpisodeCaptureConfig(instCfg map[string]any) episodeCaptureConfig {
	out := episodeCaptureConfig{
		Mode:           episodeCaptureAutoBalanced,
		PersonalPrompt: "",
		PersonalPolicy: map[string]any{},
	}
	raw, ok := instCfg["episode_capture"].(map[string]any)
	if !ok || raw == nil {
		return out
	}
	if v, ok := raw["mode"].(string); ok {
		out.Mode = normalizeCaptureMode(v)
	}
	if v, ok := raw["personal_prompt"].(string); ok {
		out.PersonalPrompt = strings.TrimSpace(v)
	}
	if v, ok := raw["personal_policy"].(map[string]any); ok && v != nil {
		out.PersonalPolicy = v
	}
	return out
}

func compilePersonalPolicy(prompt string) map[string]any {
	p := strings.ToLower(strings.TrimSpace(prompt))
	if p == "" {
		return map[string]any{}
	}
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(p, w) {
				return true
			}
		}
		return false
	}
	return map[string]any{
		"prefer_decisions":   has("решил", "решили", "итог", "выбрали", "decision", "final"),
		"prefer_preferences": has("мне важно", "предпочита", "люблю", "prefer"),
		"prefer_constraints": has("дедлайн", "бюджет", "запрет", "ошибк", "риск", "limit", "deadline"),
		"prefer_continuity":  has("следующ", "дальше", "план", "next step", "todo"),
		"ignore_smalltalk":   has("болтов", "small talk", "привет", "greeting"),
		"strict_mode":        has("только", "only", "исключительно"),
	}
}

func boolFromPolicy(m map[string]any, key string) bool {
	v, ok := m[key]
	if !ok {
		return false
	}
	b, ok := v.(bool)
	return ok && b
}

func containsAny(text string, words ...string) float64 {
	for _, w := range words {
		if strings.Contains(text, w) {
			return 1
		}
	}
	return 0
}

func isStarredTurn(text string) bool {
	t := strings.ToLower(strings.TrimSpace(text))
	return strings.Contains(t, "⭐") || strings.Contains(t, "#save") || strings.Contains(t, "!save")
}

func scoreEpisodeTurn(userText, assistantText string, isDuplicate bool, policy map[string]any) episodeSignalScores {
	t := strings.ToLower(strings.TrimSpace(userText + "\n" + assistantText))
	s := episodeSignalScores{}
	s.Decision = containsAny(t, "решили", "давай так", "итог", "выбрали", "decided", "final")
	s.Preference = containsAny(t, "мне важно", "я предпочитаю", "предпочитаю", "i prefer", "important for me")
	s.Constraint = containsAny(t, "дедлайн", "бюджет", "запрет", "ошибка", "риск", "deadline", "budget", "error", "risk")
	s.Continuity = containsAny(t, "следующий шаг", "дальше", "план", "сделай", "надо", "next step", "todo", "plan")
	if isDuplicate {
		s.Novelty = 0.1
		s.Redundancy = 1
	} else {
		s.Novelty = 1
		s.Redundancy = 0
	}
	s.SmallTalk = containsAny(t, "привет", "как дела", "спасибо", "пока", "hello", "hi", "thanks", "bye")

	decisionW := 0.24
	preferenceW := 0.18
	constraintW := 0.20
	continuityW := 0.18
	noveltyW := 0.14
	redundancyW := 0.18
	smallTalkW := 0.14

	if boolFromPolicy(policy, "prefer_decisions") {
		decisionW += 0.10
	}
	if boolFromPolicy(policy, "prefer_preferences") {
		preferenceW += 0.08
	}
	if boolFromPolicy(policy, "prefer_constraints") {
		constraintW += 0.08
	}
	if boolFromPolicy(policy, "prefer_continuity") {
		continuityW += 0.08
	}
	if boolFromPolicy(policy, "ignore_smalltalk") {
		smallTalkW += 0.10
	}

	score := decisionW*s.Decision +
		preferenceW*s.Preference +
		constraintW*s.Constraint +
		continuityW*s.Continuity +
		noveltyW*s.Novelty -
		redundancyW*s.Redundancy -
		smallTalkW*s.SmallTalk

	if boolFromPolicy(policy, "strict_mode") {
		score -= 0.08
	}
	if score < 0 {
		score = 0
	}
	if score > 1 {
		score = 1
	}
	s.Total = score
	return s
}

func shouldSaveEpisode(mode string, score episodeSignalScores, userText string, userStarred bool) (bool, string) {
	switch normalizeCaptureMode(mode) {
	case episodeCaptureAllTurns:
		return true, "mode all_turns stores every chat turn"
	case episodeCaptureMainOnly:
		if score.Total >= 0.75 {
			return true, "main_only threshold passed"
		}
		return false, "main_only threshold not reached"
	case episodeCaptureUserStarred:
		if userStarred {
			return true, "user_starred was set in chat UI"
		}
		if isStarredTurn(userText) {
			return true, "user_starred marker found"
		}
		return false, "user_starred marker not found"
	default:
		if score.Total >= 0.55 {
			return true, "auto_balanced threshold passed"
		}
		return false, "auto_balanced threshold not reached"
	}
}

func (s *Service) isLikelyDuplicateEpisode(ctx context.Context, instanceID uuid.UUID, sessionScope *string, text string) (bool, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT content
		FROM episodic_memories
		WHERE instance_id = $1
		  AND ($2::text IS NULL OR session_scope = $2)
		ORDER BY created_at DESC
		LIMIT 20`,
		instanceID, sessionScope,
	)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	want := strings.TrimSpace(strings.ToLower(text))
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return false, err
		}
		if strings.TrimSpace(strings.ToLower(c)) == want {
			return true, nil
		}
	}
	return false, rows.Err()
}

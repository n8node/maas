package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
)

// ContextLayer представляет данные одного слоя памяти для контекста
type ContextLayer struct {
	InstanceID   uuid.UUID `json:"instance_id"`
	MemoryType   string    `json:"memory_type"`
	Role       string    `json:"role"`
	Content    string    `json:"content"`
	Priority   int       `json:"priority"`
	Tokens     int       `json:"tokens"`
	CitationRefs []string  `json:"citation_refs,omitempty"`
}

// ContextResult готовый контекст для LLM
type ContextResult struct {
	AgentID          string         `json:"agent_id"`
	ScopeUserID      string         `json:"scope_user_id,omitempty"`
	ScopeSessionID   string         `json:"scope_session_id,omitempty"`
	Layers           []ContextLayer `json:"layers"`
	LayersUsed       []string       `json:"layers_used"`
	LayersSkipped    []string       `json:"layers_skipped"`
	CombinedContext  string         `json:"combined_context"`
	TotalTokens      int            `json:"total_tokens"`
	MaxContextTokens int            `json:"max_context_tokens"`
	Truncated        bool           `json:"truncated"`
	WhyIncluded      string         `json:"why_included,omitempty"`
}

// contextRuntimeConfig конфигурация для сборки контекста
type contextRuntimeConfig struct {
	MaxContextTokens int
	LayerWeights     map[string]float64
}

func parseContextRuntimeConfig(raw []byte) contextRuntimeConfig {
	out := contextRuntimeConfig{
		MaxContextTokens: DefaultMaxContextTokens,
		LayerWeights:     map[string]float64{},
	}
	if len(raw) == 0 {
		return out
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return out
	}
	if v, ok := m["max_context_tokens"].(float64); ok && v > 0 {
		out.MaxContextTokens = int(v)
	}
	if w, ok := m["layer_weights"].(map[string]any); ok {
		for k, v := range w {
			if fv, ok := v.(float64); ok {
				out.LayerWeights[k] = fv
			}
		}
	}
	return out
}

// GetContext собирает готовый контекст из всех слоёв памяти агента
func (s *Service) GetContext(ctx context.Context, agentID, userID uuid.UUID, scopeUserID, scopeSessionID *string) (*ContextResult, error) {
	// Получаем агента со слоями
	ag, layers, err := s.GetWithLayers(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}

	cfg := parseContextRuntimeConfig(ag.Config)

	result := &ContextResult{
		AgentID:          agentID.String(),
		MaxContextTokens: cfg.MaxContextTokens,
		Layers:           make([]ContextLayer, 0, len(layers)),
		LayersUsed:       make([]string, 0, len(layers)),
		LayersSkipped:    make([]string, 0),
	}

	if scopeUserID != nil {
		result.ScopeUserID = *scopeUserID
	}
	if scopeSessionID != nil {
		result.ScopeSessionID = *scopeSessionID
	}

	// Собираем данные из всех включенных слоёв
	for _, layer := range layers {
		if !layer.Enabled {
			result.LayersSkipped = append(result.LayersSkipped, fmt.Sprintf("%s:%s (disabled)", layer.MemoryType, layer.InstanceID.String()))
			continue
		}

		layerCtx, err := s.fetchLayerContext(ctx, layer, userID, scopeUserID, scopeSessionID, cfg.MaxContextTokens/4)
		if err != nil {
			result.LayersSkipped = append(result.LayersSkipped, fmt.Sprintf("%s:%s (error: %v)", layer.MemoryType, layer.InstanceID.String(), err))
			continue
		}

		if layerCtx.Content == "" {
			result.LayersSkipped = append(result.LayersSkipped, fmt.Sprintf("%s:%s (empty)", layer.MemoryType, layer.InstanceID.String()))
			continue
		}

		result.Layers = append(result.Layers, *layerCtx)
		result.LayersUsed = append(result.LayersUsed, fmt.Sprintf("%s:%s", layer.MemoryType, layer.InstanceID.String()))
	}

	// Сортируем по приоритету (чем меньше число, тем выше приоритет)
	sort.Slice(result.Layers, func(i, j int) bool {
		return result.Layers[i].Priority < result.Layers[j].Priority
	})

	// Собираем общий контекст с учетом лимита токенов
	result.CombinedContext, result.TotalTokens, result.Truncated = assembleContext(result.Layers, cfg.MaxContextTokens)

	// Генерируем пояснение что включено
	if len(result.LayersUsed) > 0 {
		parts := make([]string, 0, len(result.Layers))
		for _, l := range result.Layers {
			weight := ""
			if w, ok := cfg.LayerWeights[l.MemoryType]; ok && w > 0 {
				weight = fmt.Sprintf(" (вес %.2f)", w)
			}
			parts = append(parts, fmt.Sprintf("%s%s: %d токенов", prettyMemoryType(l.MemoryType), weight, l.Tokens))
		}
		result.WhyIncluded = "Контекст собран из: " + strings.Join(parts, ", ")
		if result.Truncated {
			result.WhyIncluded += ". Часть данных обрезана по лимиту токенов."
		}
	}

	return result, nil
}

// fetchLayerContext получает контекст из конкретного слоя
func (s *Service) fetchLayerContext(ctx context.Context, layer LayerDetail, userID uuid.UUID, scopeUserID, scopeSessionID *string, maxTokens int) (*ContextLayer, error) {
	result := &ContextLayer{
		InstanceID: layer.InstanceID,
		MemoryType: layer.MemoryType,
		Role:       layer.Role,
		Priority:   layer.Priority,
	}

	mt := strings.ToLower(strings.TrimSpace(layer.MemoryType))

	switch mt {
	case "working":
		// Working memory - берем последние записи по сессии напрямую из БД
		if scopeSessionID != nil {
			rows, err := s.pool.Query(ctx, `
				SELECT key, value
				FROM working_memory
				WHERE instance_id = $1 AND session_id = $2
				ORDER BY updated_at DESC LIMIT 50`,
				layer.InstanceID, *scopeSessionID)
			if err != nil {
				return nil, err
			}
			defer rows.Close()

			var parts []string
			for rows.Next() {
				var key string
				var value string
				if err := rows.Scan(&key, &value); err != nil {
					continue
				}
				parts = append(parts, fmt.Sprintf("%s: %s", key, value))
			}
			result.Content = strings.Join(parts, "\n")
			result.CitationRefs = []string{"working:session:" + *scopeSessionID}
		} else {
			result.Content = "Working memory: требуется указать session_id"
		}

	case "episodic":
		// Episodic memory - последние события по пользователю
		if scopeUserID != nil {
			rows, err := s.pool.Query(ctx, `
				SELECT content, created_at
				FROM episodic_memories
				WHERE instance_id = $1 AND user_id = $2
				ORDER BY created_at DESC LIMIT 20`,
				layer.InstanceID, *scopeUserID)
			if err != nil {
				return nil, err
			}
			defer rows.Close()

			var parts []string
			count := 0
			for rows.Next() {
				var content string
				var createdAt string
				if err := rows.Scan(&content, &createdAt); err != nil {
					continue
				}
				// Берем только дату без времени
				datePart := createdAt
				if len(createdAt) > 10 {
					datePart = createdAt[:10]
				}
				parts = append(parts, fmt.Sprintf("[%s] %s", datePart, content))
				count++
				if count >= 10 {
					break
				}
			}
			result.Content = strings.Join(parts, "\n")
			result.CitationRefs = []string{"episodic:recent:" + *scopeUserID}
		} else {
			result.Content = "Episodic memory: требуется указать user_id"
		}

	case "rag":
		// RAG - просто количество документов и последние загруженные
		rows, err := s.pool.Query(ctx, `
			SELECT filename
			FROM rag_sources
			WHERE instance_id = $1 AND user_id = $2
			ORDER BY created_at DESC LIMIT 5`,
			layer.InstanceID, userID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		var filenames []string
		for rows.Next() {
			var fn string
			if err := rows.Scan(&fn); err != nil {
				continue
			}
			filenames = append(filenames, fn)
		}

		if len(filenames) > 0 {
			var parts []string
			parts = append(parts, fmt.Sprintf("База знаний (RAG): %d документов", len(filenames)))
			for _, fn := range filenames {
				parts = append(parts, fmt.Sprintf("- %s", fn))
			}
			result.Content = strings.Join(parts, "\n")
			result.CitationRefs = []string{"rag:sources"}
		}

	case "wiki":
		// Wiki - ключевые концепции
		rows, err := s.pool.Query(ctx, `
			SELECT title
			FROM wiki_concepts
			WHERE instance_id = $1 AND user_id = $2 AND state = 'active'
			ORDER BY updated_at DESC LIMIT 5`,
			layer.InstanceID, userID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		var titles []string
		for rows.Next() {
			var t string
			if err := rows.Scan(&t); err != nil {
				continue
			}
			titles = append(titles, t)
		}

		if len(titles) > 0 {
			var parts []string
			parts = append(parts, fmt.Sprintf("Wiki: %d активных концепций", len(titles)))
			for _, t := range titles {
				parts = append(parts, fmt.Sprintf("- %s", t))
			}
			result.Content = strings.Join(parts, "\n")
			result.CitationRefs = []string{"wiki:concepts"}
		}

	case "graph":
		// Graph - статистика сущностей
		var entityCount, relationCount int
		err := s.pool.QueryRow(ctx, `
			SELECT 
				(SELECT COUNT(*) FROM graph_entities WHERE instance_id = $1),
				(SELECT COUNT(*) FROM graph_relations WHERE instance_id = $1)`,
			layer.InstanceID).Scan(&entityCount, &relationCount)
		if err != nil {
			return nil, err
		}
		result.Content = fmt.Sprintf("Graph: %d сущностей, %d связей", entityCount, relationCount)
		result.CitationRefs = []string{"graph:stats"}

	case "reflective":
		// Reflective - паттерны и реакции
		if scopeUserID != nil {
			rows, err := s.pool.Query(ctx, `
				SELECT name
				FROM reflective_patterns
				WHERE instance_id = $1 AND user_id = $2 AND state = 'active'
				ORDER BY created_at DESC LIMIT 5`,
				layer.InstanceID, *scopeUserID)
			if err != nil {
				return nil, err
			}
			defer rows.Close()

			var names []string
			for rows.Next() {
				var n string
				if err := rows.Scan(&n); err != nil {
					continue
				}
				names = append(names, n)
			}

			if len(names) > 0 {
				var parts []string
				parts = append(parts, fmt.Sprintf("Паттерны поведения: %d", len(names)))
				for _, n := range names {
					parts = append(parts, fmt.Sprintf("- %s", n))
				}
				result.Content = strings.Join(parts, "\n")
				result.CitationRefs = []string{"reflective:patterns:" + *scopeUserID}
			}
		}

	default:
		result.Content = fmt.Sprintf("Неизвестный тип памяти: %s", layer.MemoryType)
	}

	result.Tokens = estimateTokens(result.Content)
	return result, nil
}

// assembleContext собирает финальный контекст с учетом лимита
func assembleContext(layers []ContextLayer, maxTokens int) (string, int, bool) {
	var parts []string
	var totalTokens int
	truncated := false

	for _, layer := range layers {
		layerTokens := layer.Tokens

		// Если добавление этого слоя превысит лимит
		if totalTokens+layerTokens > maxTokens {
			// Пробуем добавить часть слоя
			remaining := maxTokens - totalTokens
			if remaining > 100 {
				cutContent := cutToTokens(layer.Content, remaining)
				parts = append(parts, fmt.Sprintf("[%s] %s", prettyMemoryType(layer.MemoryType), cutContent))
				totalTokens += estimateTokens(cutContent)
				truncated = true
			}
			break
		}

		parts = append(parts, fmt.Sprintf("[%s] %s", prettyMemoryType(layer.MemoryType), layer.Content))
		totalTokens += layerTokens
	}

	return strings.Join(parts, "\n\n"), totalTokens, truncated
}

// cutToTokens обрезает текст примерно до указанного количества токенов
func cutToTokens(text string, maxTokens int) string {
	// Грубая оценка: 1 токен ≈ 3 символа
	maxChars := maxTokens * 3
	if utf8.RuneCountInString(text) <= maxChars {
		return text
	}
	runes := []rune(text)
	return string(runes[:maxChars]) + "..."
}

// estimateTokens грубо оценивает количество токенов
func estimateTokens(text string) int {
	// Консервативная оценка: 1 токен ≈ 3 символа
	if text == "" {
		return 0
	}
	return utf8.RuneCountInString(text) / 3
}

// prettyMemoryType красивое название типа памяти
func prettyMemoryType(mt string) string {
	switch strings.ToLower(mt) {
	case "rag":
		return "База знаний"
	case "wiki":
		return "Wiki"
	case "episodic":
		return "История"
	case "working":
		return "Текущая сессия"
	case "graph":
		return "Граф знаний"
	case "reflective":
		return "Паттерны"
	default:
		return mt
	}
}

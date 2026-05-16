package handler

type ErrorResponse struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
	Meta map[string]any `json:"meta,omitempty"`
}

type MeResponse struct {
	Data struct {
		User struct {
			ID    string `json:"id"`
			Email string `json:"email"`
			Role  string `json:"role"`
		} `json:"user"`
	} `json:"data"`
}

type APIKeysListResponse struct {
	Data struct {
		APIKeys []apiKeyRow `json:"api_keys"`
	} `json:"data"`
}

type APIKeyCreateResponse struct {
	Data struct {
		APIKey struct {
			ID        string `json:"id"`
			Name      string `json:"name"`
			Key       string `json:"key"`
			KeyPrefix string `json:"key_prefix"`
			CreatedAt string `json:"created_at"`
			Warning   string `json:"warning"`
		} `json:"api_key"`
	} `json:"data"`
}

type InstancesListResponse struct {
	Data struct {
		Instances []map[string]any `json:"instances"`
	} `json:"data"`
}

type InstanceCreateResponse struct {
	Data struct {
		ID string `json:"id"`
	} `json:"data"`
}

type InstanceGetResponse struct {
	Data struct {
		Instance map[string]any `json:"instance"`
	} `json:"data"`
}

type IngestResponse struct {
	Data map[string]any `json:"data"`
}

type QueryResponse struct {
	Data struct {
		Message             string           `json:"message"`
		Citations           []map[string]any `json:"citations"`
		TokensUsed          int              `json:"tokens_used"`
		Synthesized         bool             `json:"synthesized"`
		WikiRelatedConcepts []map[string]any `json:"wiki_related_concepts,omitempty"`
	} `json:"data"`
}

type AgentsListResponse struct {
	Data struct {
		Agents []map[string]any `json:"agents"`
	} `json:"data"`
}

type AgentCreateResponse struct {
	Data struct {
		AgentID string `json:"agent_id"`
	} `json:"data"`
}

type patchAgentBodyDoc struct {
	Name   *string        `json:"name"`
	Status *string        `json:"status"`
	Config map[string]any `json:"config"`
}

type AgentGetResponse struct {
	Data map[string]any `json:"data"`
}

type AgentQueryResponse struct {
	Data map[string]any `json:"data"`
}

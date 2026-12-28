package llm

import "testing"

func TestValidateProviderCredentials(t *testing.T) {
	if err := ValidateCredentials(ProviderYandexGPT, Credentials{"api_key": "key"}); err == nil {
		t.Fatal("expected folder id validation")
	}
	if err := ValidateCredentials(ProviderYandexGPT, Credentials{"api_key": "key", "folder_id": "folder"}); err != nil {
		t.Fatal(err)
	}
	if err := ValidateCredentials(ProviderGigaChat, Credentials{"api_key": "key"}); err == nil {
		t.Fatal("expected scope validation")
	}
	if err := ValidateCredentials(ProviderOllama, Credentials{}); err != nil {
		t.Fatal(err)
	}
}

func TestPriorityProviderDescriptorsAreTruthful(t *testing.T) {
	kie, ok := Descriptor(ProviderKieAI)
	if !ok {
		t.Fatal("Kie.ai descriptor missing")
	}
	if kie.SupportsModelDiscovery {
		t.Fatal("Kie.ai must use manual models until discovery is documented")
	}
	if Supports(kie.Capabilities, CapabilityEmbeddings) {
		t.Fatal("Kie.ai must not advertise embeddings without API support")
	}
}

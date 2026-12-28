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
	if !kie.SupportsModelDiscovery {
		t.Fatal("Kie.ai model catalog should be available after authenticated credit check")
	}
	if len(kie.Capabilities) != 0 {
		t.Fatal("Kie.ai capabilities must remain operation-specific until task adapters are wired")
	}
}

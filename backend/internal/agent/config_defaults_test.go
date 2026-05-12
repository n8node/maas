package agent

import "testing"

func TestResolveSynthesisModel(t *testing.T) {
	t.Parallel()
	cases := []struct {
		in, want string
	}{
		{"smart-default", SynthModelSmartDefault},
		{"Smart-Default", SynthModelSmartDefault},
		{"smart-balanced", SynthModelSmartBalanced},
		{"smart-fast", SynthModelSmartFast},
		{" openai/gpt-4o ", "openai/gpt-4o"},
		{"", ""},
	}
	for _, tc := range cases {
		if got := ResolveSynthesisModel(tc.in); got != tc.want {
			t.Errorf("ResolveSynthesisModel(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

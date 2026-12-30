package webhookhttp

import "testing"

func TestValidateURL(t *testing.T) {
	for _, tc := range []struct {
		name string
		url  string
		want bool
	}{
		{"https public hostname", "https://hooks.example.com/path", true},
		{"http public ip", "http://8.8.8.8/hook", true},
		{"loopback", "http://127.0.0.1/hook", false},
		{"private ip", "http://10.0.0.1/hook", false},
		{"ipv6 local", "http://[::1]/hook", false},
		{"userinfo", "https://user:pass@example.com/hook", false},
		{"unsupported scheme", "file:///etc/passwd", false},
		{"malformed port", "https://hooks.example.com:abc/hook", false},
		{"no host", "https:///hook", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateURL(tc.url)
			if (err == nil) != tc.want {
				t.Fatalf("ValidateURL(%q) error = %v, want valid %t", tc.url, err, tc.want)
			}
		})
	}
}

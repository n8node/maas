package handler

import "testing"

func TestValidateAPIKeyPermissions(t *testing.T) {
	for _, tc := range []struct {
		name        string
		permissions []string
		wantErr     bool
	}{
		{"all", []string{"*"}, false},
		{"read-write", []string{"memory:read", "memory:write"}, false},
		{"empty", nil, true},
		{"unknown", []string{"everything"}, true},
		{"duplicate", []string{"files:read", "files:read"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := validateAPIKeyPermissions(tc.permissions); (err != nil) != tc.wantErr {
				t.Fatalf("validateAPIKeyPermissions(%v) error = %v, wantErr %v", tc.permissions, err, tc.wantErr)
			}
		})
	}
}

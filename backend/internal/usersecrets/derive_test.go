package usersecrets

import "testing"

func TestStorageKeyFromJWTSecret_Deterministic(t *testing.T) {
	k1, err := StorageKeyFromJWTSecret("sixteencharslong")
	if err != nil {
		t.Fatal(err)
	}
	if len(k1) != 32 {
		t.Fatalf("len=%d", len(k1))
	}
	k2, err := StorageKeyFromJWTSecret("sixteencharslong")
	if err != nil {
		t.Fatal(err)
	}
	for i := range k1 {
		if k1[i] != k2[i] {
			t.Fatal("keys differ")
		}
	}
}

func TestStorageKeyFromJWTSecret_TooShort(t *testing.T) {
	if _, err := StorageKeyFromJWTSecret("short"); err == nil {
		t.Fatal("expected error")
	}
}

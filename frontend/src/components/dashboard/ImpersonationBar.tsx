"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { endImpersonationSession, getImpersonateEmail } from "@/lib/impersonation";

/**
 * Shown on the main dashboard when an operator opened a session as another user.
 */
export function ImpersonationBar() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    setEmail(getImpersonateEmail());
  }, []);

  if (!email) return null;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-[#bfdbfe] bg-[#dbeafe] px-7 py-2 text-[12px] text-[#1a56b0]">
      <span>
        Impersonating <strong>{email}</strong> — actions are attributed to this account and logged.
      </span>
      <button
        type="button"
        className="ml-auto text-[11px] font-medium underline"
        onClick={() => {
          endImpersonationSession();
          setEmail(null);
          router.refresh();
          window.location.href = "/";
        }}
      >
        End session
      </button>
    </div>
  );
}

# 17 — LLM providers и BYOK

## Provider implementation

`backend/internal/openrouter/chat.go` и `embeddings.go` реализуют HTTP-клиенты с timeout 120s, OpenAI-compatible JSON API и platform defaults из config. В исследованном пути — обычный request/response completion и embedding; streaming/function calling не подтверждены. OpenRouter API key нужен для platform LLM paths; без него часть функций fallback/disabled.

## BYOK

Пользователь может сохранить mode, arbitrary HTTP(S) base URL, model IDs и API key через `/user/llm-settings`. Ключ шифруется AES-256-GCM через `usersecrets.Cipher`, ключ шифрования задаёт `USER_LLM_SECRETS_KEY` (32-byte base64 key). Если cipher не настроен, BYOK save отключён. Client затем decrypts key и создаёт chat/embedding client к пользовательскому URL. Embedding output fixed to DB default dimension 1536.

## Privacy/security tradeoffs

- Запросы и содержимое памяти отправляются выбранному LLM endpoint; правила проекта описывают privacy ожидания, но фактическая сеть/политика retention поставщика не проверялась.
- BYOK URL допускает любую схему только из HTTP/HTTPS, без заметной проверки hostname/IP/private ranges. Сервер создаёт outbound client — SSRF surface и риск передачи provider credentials внутреннему/подменённому endpoint.
- Не подтверждены allowlist, egress proxy, DNS/IP pinning или redirect policy для chat/embeddings.
- Key rotation/backup/restore для `USER_LLM_SECRETS_KEY` не оценены; потеря ключа сделает ciphertext недоступным.
- LLM prompt injection, refusal handling, structured output robustness и cost accuracy не тестировались.

## Рекомендации

Добавить безопасную политику разрешённых endpoint, запрет private/link-local/metadata IP после DNS resolution, redirect validation и сетевой egress controls; тесты на DNS rebinding. Документировать передачу данных и retention, encrypt secrets с versioned envelope/KMS в production, ограничивать model/base URL изменениями и фиксировать usage/latency/error budgets.
# 23 — Надёжность и фоновые задачи

## File ingest

PostgreSQL сохраняет status/progress/result, workspace owner и инициатора; in-process goroutine ограничены семафором capacity 3; timeout 20 минут. Startup recovery меняет все `processing` tasks в queued и заново schedule'ит queued задачи. Существующий Tasks UI/API поддерживает личные и организационные file-ingest jobs с workspace-scoped list/get/cancel/retry и историей; backend проверяет членство/роль. Расходы связываются с task в общем usage ledger, уникальность по task+operation предотвращает повторное списание при retry/recovery. Владелец подтвердил работу после production deploy; SQL search-column ошибка устранена в `f4ba856`. Это полезно при single-process restart, однако orchestration не эквивалентно durable broker/worker service и не означает, что каждый background process приложения представлен в Tasks.

## Email verification delivery

Registration persists the account and returns the session without waiting for SMTP; it launches verification delivery in an in-process goroutine with a one-minute context timeout. Delivery failures are logged with `email verification request failed` and `source=registration`. A successful send and link confirmation were manually reported by the owner. The send is not a durable queued job: a process restart can lose pending work, and SMTP response timeouts have occurred intermittently. Authenticated resend remains available from account Email settings.

Operational notes: the verification link must include the frontend base path `/dashboard`; the root path is routed to WordPress. For the reported Yandex setup, owner-confirmed SMTP used port 587 with STARTTLS after intermittent port-465 response timeouts. Test-email success validates that test request/provider path only; it does not by itself prove application verification/invitation delivery.

## Webhook delivery

Publisher inserts pending rows в DB; dispatcher запускает polling каждые 2 секунды и обрабатывает batch до 25. HTTP timeout 10 секунд. Retry до 4 attempts (initial + 3 retries) с возрастающим backoff 10/60/300 seconds; после failure updates delivery и consecutive failures, выключает webhook по threshold 10. Схема/код поддерживают retry history.

## Надёжностные вопросы

- Из прочитанного кода нельзя подтвердить atomic claim/locking нескольких dispatcher replicas; потенциальна повторная отправка/гонка.
- File task worker стартует через goroutine и выполняет sem acquire; shutdown hook вызываемый `WaitFileIngestWorkers` в server shutdown path не подтверждён.
- Recovery сбрасывает все processing jobs при запуске процесса; поведение при двух активных процессах требует review.
- External calls и DB transaction boundaries могут приводить к duplicate side effects; webhook signature есть, delivery semantics и consumer idempotency не документированы.
- Progress/status errors и retry exhaustion должны наблюдаться, но metrics/alerts не подтверждены.

## Рекомендации

Добавить lease/claim атомарным SQL и worker ownership, идемпотентные jobs, graceful drain, retry jitter/dead-letter/manual replay, concurrency tests, crash injection и multi-replica integration tests на disposable PostgreSQL/S3 mock.
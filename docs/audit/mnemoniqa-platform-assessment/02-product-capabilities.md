# 02 — Возможности продукта и фактический статус

| Возможность | Статус в исходниках | Наблюдаемая граница |
|---|---|---|
| Регистрация, login, `/auth/me`, email verification | Реализовано для проверенного основного сценария | Владелец подтвердил регистрацию, доставку verification email, открытие ссылки и возврат с успехом в кабинет; отправка при регистрации асинхронная. Полный scope FR-201 по PD-21 и непрерывная SMTP-доставка этим не подтверждаются |
| API keys | Реализовано | Создание/листинг/удаление и Bearer/X-API-Key auth |
| RAG | Реализовано частично | Embeddings, vector search, источники/chunks; метрики и topics не полноценные |
| Wiki | Реализовано частично | Инgest, concept/source lifecycle, предложения Gardener; модель/качество не измерялись |
| Episodic | Реализовано частично | Эпизоды, scope и temporal query; batch decay/analytics отсутствуют |
| Working | Реализовано как key-value memory | Отдельные сессии/ключи; не является текстовым семантическим поиском |
| Graph | Реализовано частично | SQL entities/relations, LLM extraction/fallback, keyword query/traversal; не graph database |
| Reflective | Ограниченно | Reactions/stats API; patterns/tensions и unified text query не реализованы |
| Agent | Оркестрация слоёв | Unified query/ingest, управление layers; нет подтверждённого автономного tool runtime |
| Файлы | Реализовано частично | S3 upload (если настроен), parser и queued ingest для поддержанных memory types; существующий Tasks UI/API работает в личном и организационном workspace с проверкой scope, историей, поиском и cancel/retry. Не является универсальным job broker для всех подсистем |
| Webhooks | Реализовано для личных и организационных workspace | Общие CRUD/test/history API и UI; workspace ownership с creator attribution, role checks owner/admin, event/delivery scoping, persisted workspace context для retries, HMAC signatures и SSRF-resistant outbound client (public IP resolution, redirects disabled). Существующие personal hooks backfill-ятся миграцией; отдельный webhook plan cap не добавлялся. Миграция `00065` и изменения source опубликованы в `main`, но production deployment/DB migration отдельно не подтверждались |
| Billing | MVP | Планы и токеновые buckets; нет внешнего PSP/settlement |
| BYOK | Реализовано условно | AES-GCM encrypted key, пользовательский base URL и models; зависит от key и клиента |
| SMTP application email | Реализовано и вручную проверено для verification email | Суперадмин-провайдер с TLS/STARTTLS; тестовое письмо и verification email доставлены. При эксплуатации был intermittent timeout на Yandex: порт 587/STARTTLS с VPS проверен как рабочий. Delivery писем-приглашений и их acceptance ещё не проверены |
| Self-editing core memory | Не подтверждено | Wizard/UI описывает возможности; рабочий backend tool API/runtime не найден |
| Feature flags | Хранение без применения | JSON в platform settings; вызовов/guards в бизнес-коде не найдено |
| Admin workers dashboard | Placeholder | API возвращает пустой список и пояснение |
| Agent analytics / часть KPI | Частично placeholder | Hard-coded demo arrays либо нулевые/fallback значения в UI |

## Карта пользовательского результата

Пользователь может создать memory instance, записать текст (и при корректной конфигурации файл), выполнить типоспецифичный запрос, просмотреть часть данных и управлять настройками. API authentication и tenant ID присутствуют в распространённых handler/service paths, но полное покрытие каждого read/write path не доказано одной компиляцией.

Dashboard объединяет реальные формы и статические интерфейсные обещания. Наличие tab/кнопки не означает соответствующий backend job: пример — Episodic `Run decay now`, который показывает сообщение о недоступном отдельном batch job.

## Что нельзя заявлять как готовое

- Автономный multi-tool agent, self-editing memory, snapshots/rollback core memory.
- Семантические RAG topics/иерархические кластеры.
- Reflective pattern discovery и tension resolution.
- Реальные очереди workers, отдельный горизонтально масштабируемый job service.
- Оплаченные транзакции через реальный платёжный провайдер.
- Реальную query analytics, точные dashboard метрики или production SLA.

Ссылки: [RAG](09-rag-memory.md), [Agents](15-agents.md), [UX](26-ux-and-maturity.md).
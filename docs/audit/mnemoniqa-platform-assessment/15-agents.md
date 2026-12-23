# 15 — Agents и unified memory

## Реальная модель

Таблицы `agents`/`agent_layers` описывают объект агента и ссылки на memory instances с ролью/весом/порядком. Backend service `UnifiedQuery` получает слои и параллельно запрашивает пригодные типы памяти, затем собирает результат. Это orchestrator для retrieval, но не автономный agent execution loop.

Agents поддерживает личный и организационный workspace. Владение и данные агентов, чатов, запросов и snapshots изолированы по workspace; участники организации могут читать, выполнять запросы и работать с чатом, а управленческие операции доступны владельцам и администраторам. Лимиты создания и биллинг выбираются по workspace.

`UnifiedIngest` требует `target_memory_type` и маршрутизирует запись на соответствующий слой. UI quickstart прямо говорит, что auto-routing planned. В handler `agentQueryBody` нет полей synthesis model, merge strategy, contradiction flags, max context или self-edit tool choices.

## Реальные ограничения

- Reflective query возвращает явное not implemented сообщение.
- Working использует отдельный session/key API, не текстовый retrieval.
- В доступном пути нет подтверждённого финального LLM synthesis, нормализации citations или autonomous tool calls.
- UI wizard предлагает веса/priority/all стратегии, synthesis и 9 self-edit tools; нужно сверить реальные поля create/patch. Наличие контролов не доказывает effect.
- Agent health route из quick reference UI не зарегистрирован в серверной маршрутизации, насколько видно в исследованном `server.go`.

## Рекомендации

Сузить API/UI claims до retrieval orchestration либо реализовать и тестировать synthesis отдельно. Создать OpenAPI contract для create/query/ingest/layers; добавить tests на ownership слоёв, duplicate type, partial failures, cancellation, limits, context budget и token accounting. Self-editing следует считать отдельным проектом, а не скрытой настройкой существующего агента.
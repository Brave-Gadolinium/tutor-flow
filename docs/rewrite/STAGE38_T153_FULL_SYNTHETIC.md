# T15.3 ETL — фазы I/J: ДЗ, посещаемость, игровой профиль; полный синтетический перенос

Дата: 2026-12-29. Изолированная `tutor_flow_t15etl`, два синтетических преподавателя/два batch по 102 строки. Реальные данные не использовались, production не затрагивался.

## Фаза I: домашние задания и посещаемость

- `homeworkAssignments → learning_homework_assignments`: сохранены владелец, ученик, ссылки на занятие/узел курса, название, описание, срок, статус, revision, reward_revision, tier, начисленные historical coins/XP, комментарий и времена. Значения проверяются; награды не начисляются повторно.
- `homeworkSubmissions → learning_homework_submissions`: ревизии, тексты, URL, времена, комментарии, tier и исторические coins/XP. Таблица защищена триггерами неизменяемости; повтор только читает и сверяет. В legacy-снимке нет вложений (0 файлов): attachments не выдумываются; тексты/ссылки/оценки сохранены. Импортёр откажется писать ДЗ в целевой базе с ненулевыми attachments.
- `lessonAttendances → learning_attendance`: только существующий участник завершённого занятия; статус present/absent/late/excused, заметка≤500 и автор. Для A: 5 заданий, 4 сдачи, 7 посещаемостей; B: те же 5/4/7. Повтор A — REPLAY: 5/4/7 совпали, вставок нет. Итого в БД 10 заданий, 8 сдач, 14 посещаемостей, 0 вложений.

## Фаза J: игровые поля профиля, миграция 021

- `021_student_game_profile.sql` добавляет к `student_profiles` `avatar_id` (default), `character_class` (default), `current_node_id` FK на `course_nodes ON DELETE RESTRICT`. Миграция применена на tutor_flow_t15etl; tsc backend и backend:build exit 0.
- Монеты/XP/уровень не дублируются: источник истины — неизменяемый ledger T12. Перед обновлением ETL сверяет суммы coins/XP профиля с ledger. Совпадение точное у всех. Уровень вычисляется `levelForXp`: 100×n XP за переход n→n+1.
- Расхождения устаревшего кэша legacy обнаружены и выведены в `normalizedLevels`, а не скрыты: `profile_showcase-eva` legacyLevel=4 при ledgerXp=420 → канонический уровень 3; `profile_showcase-maxim` legacyLevel=5 при ledgerXp=850 → канонический уровень 4. Остальные совпали. Кэш legacy не записывается поверх производного значения. Это ограничение согласования исходного снимка, не ошибка ledger.
- A APPLIED: `profileGameUpdated=4`; повтор REPLAY: `profileGameReplayed=4`. B APPLIED: `profileGameUpdated=4`. Сохранены avatar/class/currentNode всех 8 профилей (по 4 на batch).
- Итоговый статус нормализатора: **`implementedTables=19/19 stagedTables=19 pendingTables=0`**, по 95 записей `etl_id_map` на batch. В SQL-карте нет attachment-сущностей; файлы отсутствуют в исходнике.

## Проверки и границы

Логи: `checks/stage39-etl-i1.txt`, `stage39-etl-i2-replay.txt`, `stage40-migrate-021.txt`, `stage40-etl-full-a.txt`, `stage40-etl-replay-a.txt`, `stage40-etl-full-b.txt`; `stage40-backend-tsc.txt` exit0, `stage40-backend-build.txt` exit0, `stage40-unit.txt` — 30 файлов/141 тест PASS.

Границы: перенесён синтетический backup v4 на изолированную БД; это не прогон реальных пользовательских данных и не production-приёмка. Серверные ledger/бизнес-правила не обходились; несовместимый legacy level отражён в отчёте. Остаются финальные T16-стабилизация/сквозной сценарий и организационные T15.4/T15.5, требующие явного разрешения владельца для реальных данных/почты/развёртывания. Production NO-GO; пользовательская приёмка не объявляется.

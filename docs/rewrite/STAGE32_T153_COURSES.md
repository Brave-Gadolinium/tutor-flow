# Этап 32 — T15.3 фаза C: ученики, настройки и курсы

Дата: 2026-12-29. Статус: **частичный срез T15.3; не полный ETL.** Продолжает [STAGE31_T153_NORMALIZE.md](STAGE31_T153_NORMALIZE.md).

## Добавлено в `scripts/legacy-etl-normalize.mjs`
Без новой миграции используются append-only `etl_id_map` (018) и staging (017). В той же транзакции с прежними учениками и настройками теперь переносятся:
- `courses` → `courses`: заголовок/описание/активность, исходный `rewardConfig` целиком, createdAt/updatedAt;
- `courseNodes` → `course_nodes`: вид, позиция, уровень, `bossConfig` (требования/темы/награды), массив `prerequisite_node_ids` переводится в UUID того же курса;
- `studentProfiles.currentCourseId` → `course_assignments` (один текущий курс ученика, владелец — teacher);
- `studentNodeProgress` → `course_node_progress`: только `in_progress|completed`, сохраняются startedAt/completedAt/updatedAt; legacy-поле attempts не имеет серверного столбца и не переносится молча как другое поле.

Все ссылки проверяются до вставки; неизвестный ученик/курс/узел/предшественник или существующая цель вне карты откатывают всю транзакцию. Карта покрывает композитные строки назначения/прогресса отдельными стабильными identity UUID. Повтор проверяет карту и цели, ничего не вставляет.

## Доказательства на PostgreSQL `tutor_flow_t15etl` (синтетический v4)
- B: `REPLAY` 4 ученика,1 настройки,1 курс,7 узлов,4 назначения,4 прогресса; A: `APPLIED` те же новые сущности, затем `REPLAY` без вставок.
- Итого PostgreSQL: **2 курса, 14 узлов (8 lesson,4 practice,2 boss), 8 назначений, 8 строк прогресса, 42 строки карты**; staging неизменен 204 строки. Владельцы и UUID не пересекаются.
- Сверка связей: `bad_prereq_refs=0`, `bad_progress_refs=0`, `bad_assignment_owner=0`; `courses_with_7_nodes=2`; `progress_completed=6`, `progress_in_progress=2`; `boss_config_with_topics=2`; rewardConfig XP standard lesson у обоих курсов=125.
- Логи `checks/stage32-*.txt`.

## Что осталось
**14 из 19 таблиц ещё не нормализованы:** расписание (recurringLessons, lessonOverrides), финансы (payments), учебные награды/достижения/профили (studentProfiles как игровые данные, rewardTransactions, achievements, studentAchievements), ДЗ и вложения (homeworkAssignments/homeworkSubmissions), посещаемость (lessonAttendances), магазин/инвентарь/боссы/level-up события. Внимание: на текущем этапе импортированные ученики уже видны с курсами, но без уроков, наград и финансов; уровень/монеты/XP берутся только из серверного ledger, legacy-снимок profile.level не является источником. Предупреждения preflight о showcase-уровнях и финансах не устранены. Реальные данные не использовались; production NO-GO; приёмка не объявляется.

# Этап 35 — T15.3 фаза E: попытки босса и архив событий уровня

Дата: 2026-12-29. Статус: **частичный T15.3; нормализовано 11/19 таблиц.**

## Изменения
- `bossAttempts` → существующая append-only `boss_attempts`: UUID, преподаватель-владелец, ученик, узел-босс, результат (`failed`/`passed`/`passed_with_bonus`), автор-импортёр и исходное время. Проверяются владелец, тип узла `boss`, ссылки и точное совпадение при повторе. Импорт не вызывает `recordBossResult`, не начисляет награды/достижения и не меняет прогресс — это архивная история. Поле `lessonOverrideId` не имеет серверной колонки и не переносится; в synthetic оно null.
- Новая миграция `019_learning_level_events.sql`: `learning_level_events(id,teacher_id,student_id,from_level,to_level,xp_transaction_id,created_at)` с FK на ученика и XP-запись ledger, CHECK роста уровня и append-only триггером UPDATE/DELETE → `55000`. Это исторический архив; уровень по-прежнему вычисляется из ledger.
- `levelUpEvents` → `learning_level_events`: проверяются корректность уровней, принадлежность XP-транзакции тому же ученику и владельцу. Повтор сверяет все поля.

## Проверка PostgreSQL `tutor_flow_t15etl`
- Миграция 019 применена, backend typecheck exit 0.
- A: `APPLIED attempts=1 levels=1`; B: `APPLIED 1/1`; затем A и B — `REPLAY attempts=0 replayAttempts=1 levels=0 replayLevels=1`.
- SQL: 2 попытки (обе passed_with_bonus, два владельца), 2 события уровня (оба 1→2, два владельца), `bad_attempt_links=0`, `bad_level_links=0`, map_total=120, staging=204 без изменений.
- UPDATE `boss_attempts` → ошибка `append-only`, DELETE `learning_level_events` → ошибка `append-only`. Логи `checks/stage35-*.txt`.

## Границы
Осталось **8 из 19**: `recurringLessons`, `lessonOverrides`, `payments`, игровые поля `studentProfiles`, каталог `achievements`, `homeworkAssignments`, `homeworkSubmissions` (+вложения), `lessonAttendances`. Попытки босса не проверены через HTTP после импорта: только целостность PostgreSQL и сервисный формат существующей таблицы. Реальные данные не использовались; production NO-GO.

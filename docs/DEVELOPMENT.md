# Разработка MQDR Plane

[Статус проекта](../README.md) · [Интерфейс и состояния](OWNER.md) · [Журнал проверок](VALIDATION.md)

## Карта исходников

| Задача | Где искать |
| --- | --- |
| [Профиль ESP32-C6 Super Mini](BOARD_C6.md) | Сверка назначений и режимов сборки через `python3 ci/board_c6.py`. |
| Основная сборка ESP32-C6 | [bridge/main/app.c](../bridge/main/app.c) — вход в приложение. [bridge/build.sh](../bridge/build.sh) выбирает профиль из [profiles.json](../bridge/profiles.json) и режим сборки. Main обозначен как `unified`, Service как `service`. |
| Приём и диагностика | [receiver.c](../bridge/main/receiver.c) обрабатывает CRSF, [monitor.h](../bridge/main/monitor.h) формирует снимки, [usb_adc.h](../bridge/main/usb_adc.h) описывает обмен по USB для измерений. |
| Настройки и напряжение | [profile.c](../bridge/main/profile.c), [output_limits.h](../bridge/main/output_limits.h), [battery.c](../bridge/main/battery.c) и [adc_c6.c](../bridge/main/adc_c6.c). |
| USB-конфигуратор | [index.html](../configurator/index.html) и [app.js](../configurator/app.js) — страницы и Web Serial. [update.js](../configurator/update.js) — каталог версий и мастер, [firmware](../configurator/firmware/) — локальные образы, [sw.js](../configurator/sw.js) — кеш приложения. |
| Встроенный веб-интерфейс Service | [service_gate.h](../bridge/main/service_gate.h) — доступность Wi-Fi, [service_wifi.c](../bridge/main/service_wifi.c) — HTTP, [service_wifi.html](../bridge/main/service_wifi.html) — страница. Встраивание ресурсов задаёт [CMakeLists.txt](../bridge/main/CMakeLists.txt). |
| Другие направления | [main](../main/) и [test.sh](../test.sh) образуют отдельную цель. [radio/models](../radio/models/) содержит модели EdgeTX, [research](../research/) — исследования, [ci](../ci/) и [workflows](../.github/workflows/) — автоматизацию проверок и упаковки. |

**Принцип интерфейса.** Для одинаковых настроек USB и Wi-Fi должны одинаково объяснять доступность действия, отличие черновика от сохранённых данных и результат чтения или записи. Общие модули — [protocol.js](../configurator/protocol.js) для разбора и CRC кадров, [device_state.js](../configurator/device_state.js) для актуальности и статуса напряжения, [limits.js](../configurator/limits.js), [calibration.js](../configurator/calibration.js) и [bench.js](../configurator/bench.js). Страницы и способы обмена различаются. Правка локальной страницы USB сама по себе не обновляет страницу внутри образа Service.

## Программные проверки

Команды выполняются из корня проекта без физической платы. Границы проверок описаны в [VALIDATION.md](VALIDATION.md). Ниже перечислены доступные проверки, у каждой свой охват.

| Команда | Охват и условия |
| --- | --- |
| `sh test.sh` | Отдельные тесты корневого [main](../main/) на C11. |
| `sh bridge/test.sh` | Компилятор C11 и Python 3. Проверка приёмника для шести профилей, расчёта напряжения, монитора, настроек и логики Service. |
| `sh ci/test.sh` | Включает предыдущую проверку bridge, тесты калибровки, моделей EdgeTX и упаковки. Для моделей нужны C++17 и исходники парсера EdgeTX 2.12.6 по пути из [check.sh](../radio/models/check.sh). |
| `node --test tests/bench_regressions.mjs tests/limits_regressions.mjs` | Регрессии общих модулей в Node.js без браузера. |
| `node tests/service_wifi.mjs` | Встроенная страница в Chrome с имитацией HTTP API. Скрипт запускает собственный локальный сервер. |
| `TEST_PORT=8766 node tests/configurator.mjs` | USB-интерфейс в Chrome с имитацией Web Serial. Сначала запустите [сервер конфигуратора](OWNER.md#первый-запуск-без-платы) в другом терминале. |

Для браузерных тестов путь к Chrome можно задать переменной `CHROME`. Для отдельных сценариев добавьте к команде USB-теста один аргумент — `--status-only`, `--bench-only` или `--update-only`. Для последнего задайте `MQDR_TEST_BUILD` как путь к каталогу совместимой сборки с `bootloader/bootloader.bin` и `partition_table/partition-table.bin`. [tests/update.mjs](../tests/update.mjs) вызывается из USB-теста.

### Единый прогон C6

Из корня проекта с C11, Python 3, Node.js (с `node:zlib.crc32`, проверено на 24), Chrome и подготовленным ESP-IDF выполните один из вариантов:

```sh
sh ci/validate_c6.sh
MQDR_SDK_ROOT=../MQDR_Plane sh ci/validate_c6.sh
sh ci/validate_c6.sh --skip-build
sh ci/validate_c6.sh --skip-build /path/to/build-root
```

Второй вариант использует существующие `.sdk/idf` и `.tools` соседнего репозитория с Python 3.13. Результаты сборки остаются в `build-validate-c6` (можно задать `MQDR_BUILD_ROOT=build-local`). Для повторной проверки без компиляции нужны оба подкаталога `esp32c6-unified` и `esp32c6-service`, в каждом — `mqdr_crsf.bin`, `bootloader/bootloader.bin` и `partition_table/partition-table.bin`. В этом режиме соответствие исходникам всей прошивки не гарантируется.

Сценарий проверяет образы, размер раздела, точное включение HTML и пяти JS в Service, размеры и SHA-256 всего каталога PWA и список кеширования. Далее идут host-тесты корня, bridge, калибровки и упаковки, проверка описания C6, регрессии Node и общего протокола, Wi-Fi и USB с имитацией устройства, офлайн-перезагрузка и мастер обновления. Проверка моделей EdgeTX остаётся в `sh ci/test.sh`. Серверы слушают свободные порты 127.0.0.1, Chrome запускается без окна и звука во временных профилях. Для другого пути к браузеру задайте `CHROME`.

При наличии `tests/device_model.mjs` добавляется тест Node, при наличии `tests/diagnostics_report.mjs` запускается браузерный сценарий `--report-only`. Тесты `tests/device_state_regressions.mjs`, `tests/protocol_regressions.mjs`, `ci/board_c6.py` и `tests/test_board_c6.py` обязательны. Отсутствующие дополнительные тесты помечаются `SKIP`. Ошибка обязательной проверки или обнаруженного теста завершает прогон с ненулевым кодом. Прошивка платы и публикация в сценарий не входят.

## Локальная сборка ESP32-C6

В подготовленном окружении ESP-IDF с CMake и Ninja выполните нужную команду. Если локальный набор `.tools/py` отсутствует, скрипт ожидает активированное окружение с `IDF_PATH`.

```sh
sh bridge/build.sh esp32c6 unified
sh bridge/build.sh esp32c6 service
```

По умолчанию результаты находятся в `build-c6-unified/` и `build-c6-service/`. При заданном `MQDR_BUILD_ROOT=build-local` это `build-local/esp32c6-unified/` и `build-local/esp32c6-service/`. Вызов без режима выбирает `base`. Сборка не прошивает плату. [План испытаний](VALIDATION.md) отделяет программные результаты от физических проверок.

Разбор диагностических кадров USB и Wi-Fi, проверки актуальности и статус напряжения общие, но сами таймеры, транспортная логика, state-машины сеансов и подтверждение операций пока разделены. Общая host-модель охватывает профиль L1; полные браузерные фикстуры пока отдельные. Следующий шаг — небольшими итерациями объединить тестовые состояния, затем вынести общие функции состояния и транспортные адаптеры без изменения поведения.

## Версия и упаковка

Корневой `VERSION` задаёт базовый номер. CMake добавляет суффикс `-service-bench` для Service и `-bench` для остальных сборок bridge. При смене номера согласуйте футеры, описание платы, файлы и хеши каталога, список Pages и кэш PWA. Проверьте `python3 -B ci/validate_c6.py --catalog` и полный прогон C6. Workflow релиза проверяет тег `v<номер>` и упаковывает базовые ZIP. Каталог C6 содержит отдельные приложения Main и Service.

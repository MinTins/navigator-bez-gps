# Журнал змін

Формат — [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/), версії — [SemVer](https://semver.org/lang/uk/).

## [0.2.0-alpha] — віха 2: альфа-версія

### Додано

- Рушій dead reckoning як набір класів (`src/tracking/`): `DeadReckoner` (фасад), `ParticleCloud`,
  `StepDetector`, `MotionDetector`, `OrientationTracker`, `CompassFusion`, правдоподібності, стратегії
  просування.
- Симулятор датчиків і сценарії (`src/simulation/`).
- Джерела даних `DeviceSensorSource` і `SimulatedSensorSource`, `SensorAccess` (дозволи iOS/Android, поради).
- Сервіси маршрутизації й геокодування з резервними провайдерами та перемиканням на офлайн-пакет.
- `NavigationSession` (без DOM), `Settings`, `RouteLibrary`, журнал руху.
- Еталонні тести (8 сценаріїв рушія) і модульні тести сесії, сервісів, налаштувань.
- Скрипти `npm run evaluate` і `scripts/record-golden.js`.

## [0.1.0] — віха 1: ідея, прототип, інфраструктура

### Додано

- Каркас проєкту: Vite, Vitest, ESLint, Prettier, EditorConfig, ліцензія MIT.
- Базові модулі: математика, режими пересування, `Emitter`, розпаковка gzip.
- `Route`: геометрія, профіль швидкостей, повороти; імпорт маршрутів (OSRM, GeoJSON, GPX, координати),
  розбір посилань Google, Waze й OSM.
- CI: lint, перевірка форматування й тести.

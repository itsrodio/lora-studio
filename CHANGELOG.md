# Changelog

## [1.3.0](https://github.com/itsrodio/lora-studio/compare/v1.2.1...v1.3.0) (2026-12-17)


### 🚀 Features

* **dataset,training:** fix demo manifest, add dataset edit dialog, and require captions in preflight ([#46](https://github.com/itsrodio/lora-studio/issues/46)) ([e7a14f3](https://github.com/itsrodio/lora-studio/commit/e7a14f3656caa72ad1a8553c0106ec5eeef14dea))
* **dataset:** require collection metadata on import without manifest and across dialogs ([#48](https://github.com/itsrodio/lora-studio/issues/48)) ([49023a2](https://github.com/itsrodio/lora-studio/commit/49023a2535fc88fbd4e8b5b2954c59751b2419a3))


### 🐛 Bug Fixes

* **amd:** add Windows live GPU telemetry, RDNA2/ROCm7 wheel selection, and torch pinning ([#49](https://github.com/itsrodio/lora-studio/issues/49)) ([cc20b8c](https://github.com/itsrodio/lora-studio/commit/cc20b8c0475859991cee36ad060d8534f9932ae7))

## [1.2.1](https://github.com/itsrodio/lora-studio/compare/v1.2.0...v1.2.1) (2026-12-16)


### 🐛 Bug Fixes

* **dataset:** cap low-res threshold at the assigned bucket's short side ([#45](https://github.com/itsrodio/lora-studio/issues/45)) ([f3bf472](https://github.com/itsrodio/lora-studio/commit/f3bf472b6b6b030259d150f0c3a9a2e27d1c4fcc))


### 📚 Documentation

* **examples:** add demo dataset archive for trying Dataset Studio ([#44](https://github.com/itsrodio/lora-studio/issues/44)) ([1334f59](https://github.com/itsrodio/lora-studio/commit/1334f5977d65efcfc1da9d1f8afc8517df62d8e1))
* **readme:** add Dataset Studio preview GIF ([#42](https://github.com/itsrodio/lora-studio/issues/42)) ([d803eea](https://github.com/itsrodio/lora-studio/commit/d803eeae0f28f214a008d29e420d5cbf308f921d))

## [1.2.0](https://github.com/itsrodio/lora-studio/compare/v1.1.0...v1.2.0) (2026-12-16)


### 🚀 Features

* **rocm:** add AMD ROCm GPU telemetry and training support ([#40](https://github.com/itsrodio/lora-studio/issues/40)) ([6cf2f15](https://github.com/itsrodio/lora-studio/commit/6cf2f15811f01a59d45693fd7ae413a5d8a059ec))


### 🐛 Bug Fixes

* **ci:** update ubuntu apt microsoft repo configuration ([#41](https://github.com/itsrodio/lora-studio/issues/41)) ([0d0d6fe](https://github.com/itsrodio/lora-studio/commit/0d0d6fea978ecad5bb4266d8db923bd049601a72))


### 🎨 UI

* **dashboard:** auto-hide completed runtime install progress bars ([#29](https://github.com/itsrodio/lora-studio/issues/29)) ([34b8b07](https://github.com/itsrodio/lora-studio/commit/34b8b07b01532c3a7586739dba99b28ab178f516))


### 🛠 Refactors

* **backend:** decompose monolithic modules into domain packages ([#32](https://github.com/itsrodio/lora-studio/issues/32)) ([4d34a49](https://github.com/itsrodio/lora-studio/commit/4d34a49086c047b7baf780c7afedad1ccc742678))
* **dataset:** decompose modals, gallery, buckets, and inspector ([#38](https://github.com/itsrodio/lora-studio/issues/38)) ([d94615b](https://github.com/itsrodio/lora-studio/commit/d94615bdae9560428ec5a8753c7275b610a7f585))
* **dataset:** decompose PhotoDetailView and DatasetStudio ([#39](https://github.com/itsrodio/lora-studio/issues/39)) ([c8e1b14](https://github.com/itsrodio/lora-studio/commit/c8e1b14fbaa2ef3953507b8323eec7970acd4011))
* **settings:** decompose SettingsModal and ModelsStorageSection ([#36](https://github.com/itsrodio/lora-studio/issues/36)) ([1d13335](https://github.com/itsrodio/lora-studio/commit/1d1333546609ec784c340dc6537bcb8d5253c2db))
* **training:** decompose TrainingStudio and TrainingMonitor ([#37](https://github.com/itsrodio/lora-studio/issues/37)) ([68b8bc6](https://github.com/itsrodio/lora-studio/commit/68b8bc63ef3d785d54b1f44c8b8a783b700ad55a))
* **web:** decompose api client, jobs dock, and system dashboard ([#34](https://github.com/itsrodio/lora-studio/issues/34)) ([ec9eae0](https://github.com/itsrodio/lora-studio/commit/ec9eae04eae389a7d99acc4889d636116d394d0d))


### ⚙️ CI

* **release:** pass releaseId to tauri-action to preserve release notes ([#30](https://github.com/itsrodio/lora-studio/issues/30)) ([5731dee](https://github.com/itsrodio/lora-studio/commit/5731dee07b5feabaf45a9eafc17a707282e23827))

## [1.1.0](https://github.com/itsrodio/lora-studio/compare/v1.0.0...v1.1.0) (2026-12-15)


### 🚀 Features

* **system:** add hardware capability engine, speed/quality profiles, and advanced mode ([#24](https://github.com/itsrodio/lora-studio/issues/24)) ([421051d](https://github.com/itsrodio/lora-studio/commit/421051d100c27ab7cea4979bcba0849cd8b94193))
* **system:** add sanitized diagnostic bundle and GitHub issue prefill ([#25](https://github.com/itsrodio/lora-studio/issues/25)) ([0893f4f](https://github.com/itsrodio/lora-studio/commit/0893f4fb96bfabc458d854d2bdfb4f4dd8906f35))
* **training:** add managed ai-toolkit installer, health checks, and run lifecycle ([#22](https://github.com/itsrodio/lora-studio/issues/22)) ([de363f7](https://github.com/itsrodio/lora-studio/commit/de363f7f33310eb4055e07013257323a2a6fa3ad))
* **training:** add preflight checks, persistent logs, and troubleshooting diagnostics ([#23](https://github.com/itsrodio/lora-studio/issues/23)) ([661dc77](https://github.com/itsrodio/lora-studio/commit/661dc77b74363313bc8161334b136e3e03b31aa9))


### 🐛 Bug Fixes

* **security:** resolve CodeQL path injection, regex, and CI permission alerts ([#21](https://github.com/itsrodio/lora-studio/issues/21)) ([aee1a3f](https://github.com/itsrodio/lora-studio/commit/aee1a3f45d91fcc5f3f06b59a30dd12b92d39ce4))
* **security:** sanitize training job paths in resume_job ([#27](https://github.com/itsrodio/lora-studio/issues/27)) ([6c7c7cf](https://github.com/itsrodio/lora-studio/commit/6c7c7cf0da624059510296ef67fd8882f6beab4f))


### 🎨 UI

* **dataset:** move collection close action to top toolbar and add breadcrumb ([#26](https://github.com/itsrodio/lora-studio/issues/26)) ([6282e02](https://github.com/itsrodio/lora-studio/commit/6282e0211da8644822c4b6b4fab427a8375e5ec5))


### ⚙️ CI

* **release:** set tauriScript to pnpm exec tauri for desktop builds ([#14](https://github.com/itsrodio/lora-studio/issues/14)) ([9573427](https://github.com/itsrodio/lora-studio/commit/9573427782f6cd117f973cdfaef8732ebe039fe8))

## 1.0.0 (2026-12-13)


### 🚀 Features

* implement core MVP for dataset studio, training, and system dashboard ([#6](https://github.com/itsrodio/lora-studio/issues/6)) ([0ee2e2f](https://github.com/itsrodio/lora-studio/commit/0ee2e2f2a24f5200393ac0f629fbdbc70e49ece6))
* **ui:** add custom app icons, favicon, and clean studio header ([#8](https://github.com/itsrodio/lora-studio/issues/8)) ([0e55180](https://github.com/itsrodio/lora-studio/commit/0e551809a60df23d3efb2d8b86dc02669e3067ad))


### 🐛 Bug Fixes

* **backend:** normalize whole-number floats in OpenAPI export for release-please ([#7](https://github.com/itsrodio/lora-studio/issues/7)) ([8049763](https://github.com/itsrodio/lora-studio/commit/804976375c324cac5bb1cbb44277e0b2373c53b0))


### 📚 Documentation

* add README, MIT license, contributing guide, and issue templates ([#9](https://github.com/itsrodio/lora-studio/issues/9)) ([0975932](https://github.com/itsrodio/lora-studio/commit/097593238e1511c30da2087c1e05e3ef99a747c3))


### ⚙️ CI

* **release:** add thin installer workflow, updater config, and node 26 ([#1](https://github.com/itsrodio/lora-studio/issues/1)) ([cbd363d](https://github.com/itsrodio/lora-studio/commit/cbd363dfb69f97c0be0d98b3e833761bafc98101))
* **release:** bump lockfiles in release-please and ignore generated files in oxfmt ([#3](https://github.com/itsrodio/lora-studio/issues/3)) ([b924f7d](https://github.com/itsrodio/lora-studio/commit/b924f7d809db97b24df64bfe3d3e4325eea221c7))

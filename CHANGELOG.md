# Changelog

## [1.1.0](https://github.com/itsrodio/lora-studio/compare/v1.0.0...v1.1.0) (2026-12-15)


### 🚀 Features

* **system:** add hardware capability engine, speed/quality profiles, and advanced mode ([#24](https://github.com/itsrodio/lora-studio/issues/24)) ([421051d](https://github.com/itsrodio/lora-studio/commit/421051d100c27ab7cea4979bcba0849cd8b94193))
* **system:** add sanitized diagnostic bundle and GitHub issue prefill ([#25](https://github.com/itsrodio/lora-studio/issues/25)) ([0893f4f](https://github.com/itsrodio/lora-studio/commit/0893f4fb96bfabc458d854d2bdfb4f4dd8906f35))
* **training:** add managed ai-toolkit installer, health checks, and run lifecycle ([#22](https://github.com/itsrodio/lora-studio/issues/22)) ([de363f7](https://github.com/itsrodio/lora-studio/commit/de363f7f33310eb4055e07013257323a2a6fa3ad))
* **training:** add preflight checks, persistent logs, and troubleshooting diagnostics ([#23](https://github.com/itsrodio/lora-studio/issues/23)) ([661dc77](https://github.com/itsrodio/lora-studio/commit/661dc77b74363313bc8161334b136e3e03b31aa9))


### 🐛 Bug Fixes

* **security:** resolve CodeQL path injection, regex, and CI permission alerts ([#21](https://github.com/itsrodio/lora-studio/issues/21)) ([aee1a3f](https://github.com/itsrodio/lora-studio/commit/aee1a3f45d91fcc5f3f06b59a30dd12b92d39ce4))
* **security:** sanitize training job paths in resume_job ([#27](https://github.com/itsrodio/lora-studio/issues/27)) ([6c7c7cf](https://github.com/itsrodio/lora-studio/commit/6c7c7cf0da624059510296ef67fd8882f6beab4f))


### 🛠 Refactors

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

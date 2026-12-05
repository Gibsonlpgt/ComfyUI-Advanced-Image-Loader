# Advanced Image Loader v1.0.0 — Publishing checklist

Author: **Gibster** · License: **MIT** · Registry publisher: **@Gibster**

Repository: https://github.com/Gibsonlpgt/ComfyUI-Advanced-Image-Loader

- [x] Create GitHub repository and Comfy Registry publisher.
- [x] Generate and safely store a Registry API key; never add it to GitHub files.
- [x] Set MIT license, author, Registry publisher and repository URL.
- [x] Retain the proven v0.1.16 image-processing behaviour and frontend layouts.
- [ ] Extract this v1.0.0 package and test it in Classic Nodes and Nodes 2.0.
- [ ] Upload the **contents** of the repository-ready folder to the GitHub repository root (not a nested folder).
- [ ] Check GitHub Actions settings and add `REGISTRY_ACCESS_TOKEN` as a repository secret when ready to publish.
- [ ] Add a Registry publish workflow, then run it deliberately after the final local test. Do not include the API key in source control.
- [ ] Create a v1.0.0 GitHub tag/release after confirming the published code.
- [ ] Check the first Registry listing and ComfyUI Manager search result.

Official instructions: https://docs.comfy.org/registry/overview and https://docs.comfy.org/registry/specifications

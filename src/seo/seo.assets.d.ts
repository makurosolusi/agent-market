// Files imported with `with { type: "file" }` resolve to a path Bun.file can read, also inside the compiled binary.
declare module "*.png" { const path: string; export default path }
declare module "*.ico" { const path: string; export default path }
declare module "*.svg" { const path: string; export default path }
declare module "*.ttf" { const path: string; export default path }
declare module "*.wasm" { const path: string; export default path }

fn main() {
    println!("cargo:rerun-if-changed=ui/dist/index.html");
    if !std::path::Path::new("ui/dist/index.html").exists() {
        panic!("ui/dist is missing. Run `make ui` (cd ui && pnpm install && pnpm build) first.");
    }
}

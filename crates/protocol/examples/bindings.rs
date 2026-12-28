use aakaar_protocol::bindings;

fn main() -> std::io::Result<()> {
    for (path, text) in bindings::files() {
        std::fs::write(path, text)?;
    }
    Ok(())
}

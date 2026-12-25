use aakaar_protocol::bindings;

fn main() -> std::io::Result<()> {
    std::fs::write(bindings::path(), bindings::render())
}

use aakaar_protocol::bindings;

#[test]
fn bindings_are_up_to_date() {
    let current = std::fs::read_to_string(bindings::path()).unwrap_or_default();
    assert_eq!(
        current.replace("\r\n", "\n"),
        bindings::render(),
        "src/core/bindings.ts is out of date; run `npm run bindings`"
    );
}

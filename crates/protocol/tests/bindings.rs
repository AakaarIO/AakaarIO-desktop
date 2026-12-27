use aakaar_protocol::bindings;

#[test]
fn bindings_are_up_to_date() {
    for (path, expected) in bindings::files() {
        let current = std::fs::read_to_string(&path).unwrap_or_default();
        assert_eq!(
            current.replace("\r\n", "\n"),
            expected,
            "{} is out of date; run `npm run bindings`",
            path.display()
        );
    }
}

# Optional build speed-ups. Use with: source scripts/cargo-env.sh
# Each line does nothing on a machine that does not have the tool.
if command -v sccache >/dev/null 2>&1; then
  export RUSTC_WRAPPER=sccache
fi
if [ "$(uname -s)" = Linux ] && command -v mold >/dev/null 2>&1; then
  export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-fuse-ld=mold"
fi

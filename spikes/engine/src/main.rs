//! Card P0-8: one small program per role in the test. See README.md.

mod client;
mod http;
mod mcp;
mod model;
mod proxy;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let role = args.next().unwrap_or_default();
    let args: Vec<String> = args.collect();
    match role.as_str() {
        "client" => client::run(args).await,
        "mcp" => mcp::run().await,
        "model" => model::run(&args).await,
        "proxy" => proxy::run(&args).await,
        _ => Err("usage: engine-spike client|mcp|model|proxy".into()),
    }
}

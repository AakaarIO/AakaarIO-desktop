//! An MCP server with one host tool, on stdin and stdout.

use rmcp::{ServiceExt, tool, tool_router, transport::stdio};

#[derive(Clone)]
struct Host;

#[tool_router(server_handler)]
impl Host {
    #[tool(description = "The state of the app preview: its address, and errors in the page.")]
    fn preview_status(&self) -> String {
        r#"{"state":"running","url":"http://127.0.0.1:5173","errors":["fixed answer from the host"]}"#
            .to_owned()
    }
}

pub async fn run() -> crate::Result<()> {
    Host.serve(stdio()).await?.waiting().await?;
    Ok(())
}

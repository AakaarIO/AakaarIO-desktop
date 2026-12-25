//! An ACP client that prints everything it sees, one JSON object per line.
//!
//! `client <plan.json> <command> [args…]`, where the plan is
//! `{ "cwd", "mcp": [command, …], "answers": ["allow", "deny"], "prompts": [text, …],
//!    "idle_seconds": 5 }`. A prompt `MODEL <id>` switches the model instead.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::v1::schema::{
    ContentBlock, InitializeRequest, McpServer, McpServerStdio, NewSessionRequest,
    PermissionOptionKind, PromptRequest, RequestPermissionOutcome, RequestPermissionRequest,
    RequestPermissionResponse, SelectedPermissionOutcome, SessionNotification,
    SetSessionConfigOptionRequest, TextContent,
};
use agent_client_protocol::{AcpAgent, Agent, Client};
use serde_json::{Value, json};

use crate::Result;

pub async fn run(args: Vec<String>) -> Result<()> {
    let (plan, command) = args.split_first().ok_or("client <plan.json> <command> …")?;
    let plan: Value = serde_json::from_str(&std::fs::read_to_string(plan)?)?;
    let start = Instant::now();
    let print = move |what: &str, data: Value| {
        println!(
            "{}",
            json!({ "ms": start.elapsed().as_millis() as u64, what: data })
        );
    };

    let peak = Arc::new(Mutex::new(0));
    let done = Arc::new(AtomicBool::new(false));
    std::thread::spawn({
        let (peak, done) = (peak.clone(), done.clone());
        move || {
            while !done.load(Ordering::Relaxed) {
                let now = memory_mb().0;
                let mut peak = peak.lock().expect("the lock is never poisoned");
                *peak = now.max(*peak);
                drop(peak);
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    });

    let answers = plan["answers"].clone();
    let asked = AtomicUsize::new(0);
    let agent = AcpAgent::from_args(command)?;
    Client
        .v1()
        .on_receive_notification(
            async move |notification: SessionNotification, _connection| {
                print("update", json!(notification.update));
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: RequestPermissionRequest, responder, _connection| {
                let answer = &answers[asked.fetch_add(1, Ordering::Relaxed)];
                print(
                    "permission",
                    json!({ "request": request, "we_answer": answer }),
                );
                let wanted = if answer == "allow" {
                    PermissionOptionKind::AllowOnce
                } else {
                    PermissionOptionKind::RejectOnce
                };
                let option = request.options.iter().find(|option| option.kind == wanted);
                responder.respond(RequestPermissionResponse::new(match option {
                    Some(option) => RequestPermissionOutcome::Selected(
                        SelectedPermissionOutcome::new(option.option_id.clone()),
                    ),
                    None => RequestPermissionOutcome::Cancelled,
                }))
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(agent, async move |connection: ConnectionTo<Agent>| {
            let hello = connection
                .send_request(InitializeRequest::new(ProtocolVersion::V1))
                .block_task()
                .await?;
            print("initialized", json!(hello));

            let mut request = NewSessionRequest::new(plan["cwd"].as_str().unwrap_or("/project"));
            if let Some((program, args)) = strings(&plan["mcp"]).split_first() {
                let server = McpServerStdio::new("host", program).args(args.to_vec());
                request = request.mcp_servers(vec![McpServer::Stdio(server)]);
            }
            let session = connection.send_request(request).block_task().await?;
            print("session", json!(session));

            let seconds = plan["idle_seconds"].as_u64().unwrap_or(0);
            tokio::time::sleep(Duration::from_secs(seconds)).await;
            print("idle_memory_mb", json!(memory_mb()));
            for text in strings(&plan["prompts"]) {
                if let Some(model) = text.strip_prefix("MODEL ") {
                    let id = session.session_id.clone();
                    let request = SetSessionConfigOptionRequest::new(id, "model", model);
                    match connection.send_request(request).block_task().await {
                        Ok(_) => print("model", json!(model)),
                        Err(error) => print("model_refused", json!(error.to_string())),
                    }
                    continue;
                }
                let content = vec![ContentBlock::Text(TextContent::new(text))];
                let prompt = PromptRequest::new(session.session_id.clone(), content);
                match connection.send_request(prompt).block_task().await {
                    Ok(response) => print("turn_done", json!(response)),
                    Err(error) => print("turn_failed", json!(error.to_string())),
                }
            }
            print("after_memory_mb", json!(memory_mb()));
            done.store(true, Ordering::Relaxed);
            print(
                "peak_memory_mb",
                json!(*peak.lock().expect("the lock is never poisoned")),
            );
            Ok(())
        })
        .await?;
    Ok(())
}

fn strings(list: &Value) -> Vec<String> {
    let list = list.as_array().into_iter().flatten();
    list.filter_map(|item| Some(item.as_str()?.to_owned()))
        .collect()
}

/// Memory of every process below this one, shared pages counted once, and their names.
fn memory_mb() -> (u64, Vec<String>) {
    let mut parents = Vec::new();
    for entry in std::fs::read_dir("/proc").into_iter().flatten().flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let stat = std::fs::read_to_string(entry.path().join("stat")).unwrap_or_default();
        let Some((name, rest)) = stat.rsplit_once(')') else {
            continue;
        };
        let parent = rest
            .split_whitespace()
            .nth(1)
            .and_then(|id| id.parse::<u32>().ok());
        let name = name.split_once('(').map_or("", |(_, name)| name).to_owned();
        parents.push((pid, parent.unwrap_or(0), name));
    }
    let (mut family, mut kb, mut names) = (vec![std::process::id()], 0, Vec::new());
    while let Some(parent) = family.pop() {
        for (pid, _, name) in parents.iter().filter(|(_, of, _)| *of == parent) {
            family.push(*pid);
            let rollup = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup"));
            let rollup = rollup.unwrap_or_default();
            let pss = rollup.lines().find_map(|line| line.strip_prefix("Pss:"));
            let pss = pss.and_then(|rest| rest.split_whitespace().next()?.parse::<u64>().ok());
            kb += pss.unwrap_or(0);
            names.push(format!("{name} {}", pss.unwrap_or(0) / 1024));
        }
    }
    (kb / 1024, names)
}

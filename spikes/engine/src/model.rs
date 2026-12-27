//! A stand-in for a model, so the engine can be tested without a key: `model <listen>`.
//!
//! A prompt holds lines like `CALL write {"path":"a.txt"}`. Each request answers with the next
//! call; when all have a result, it answers with a text that quotes the last result.

use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::header::CONTENT_TYPE;
use hyper::{Request, Response, StatusCode};
use serde_json::{Value, json};

use crate::Result;
use crate::http::{Body, serve};

pub async fn run(args: &[String]) -> Result<()> {
    serve(args.first().ok_or("model <listen>")?, answer).await
}

async fn answer(request: Request<Incoming>) -> Response<Body> {
    let path = request.uri().path().to_owned();
    let body = request.into_body().collect().await;
    let body = body.map(|body| body.to_bytes()).unwrap_or_default();
    let body: Value = serde_json::from_slice(&body).unwrap_or_default();
    let text = if path.ends_with("/messages") {
        anthropic(&body)
    } else if path.ends_with("/chat/completions") {
        openai(&body)
    } else {
        let body = Full::from("not part of the stand-in").map_err(|never| match never {});
        let mut response = Response::new(body.boxed());
        *response.status_mut() = StatusCode::NOT_FOUND;
        return response;
    };
    let body = Full::from(text).map_err(|never| match never {}).boxed();
    let mut response = Response::new(body);
    let kind = "text/event-stream".parse().expect("a valid header");
    response.headers_mut().insert(CONTENT_TYPE, kind);
    response
}

enum Step {
    Call {
        id: String,
        name: String,
        input: Value,
    },
    Say(String),
}

fn next_step(body: &Value) -> Step {
    let mut calls: Vec<(String, Value)> = Vec::new();
    let mut results: Vec<String> = Vec::new();
    for message in body["messages"].as_array().into_iter().flatten() {
        let parts = match &message["content"] {
            Value::Array(parts) => parts.clone(),
            other => vec![json!({ "type": "text", "text": other })],
        };
        for part in parts {
            if part["type"] == "tool_result" || message["role"] == "tool" {
                results.push(part.to_string());
            } else if message["role"] == "user" {
                let text = part["text"].as_str().unwrap_or_default();
                let asked: Vec<_> = text.lines().filter_map(parse_call).collect();
                if !asked.is_empty() {
                    calls = asked;
                    results.clear();
                }
            }
        }
    }
    match calls.into_iter().nth(results.len()) {
        Some((name, input)) => {
            let id = format!("call_{}", body["messages"].as_array().map_or(0, Vec::len));
            Step::Call { id, name, input }
        }
        None => {
            let last = results.last().map_or("nothing", String::as_str);
            Step::Say(format!(
                "DONE. Last result: {}",
                last.chars().take(400).collect::<String>()
            ))
        }
    }
}

fn parse_call(line: &str) -> Option<(String, Value)> {
    let (name, input) = line.strip_prefix("CALL ")?.split_once(' ')?;
    Some((name.to_owned(), serde_json::from_str(input).ok()?))
}

fn anthropic(body: &Value) -> String {
    let (block, delta, stop) = match next_step(body) {
        Step::Call { id, name, input } => (
            json!({ "type": "tool_use", "id": id, "name": name, "input": {} }),
            json!({ "type": "input_json_delta", "partial_json": input.to_string() }),
            "tool_use",
        ),
        Step::Say(text) => (
            json!({ "type": "text", "text": "" }),
            json!({ "type": "text_delta", "text": text }),
            "end_turn",
        ),
    };
    let message = json!({ "id": "msg_1", "type": "message", "role": "assistant", "content": [],
        "model": body["model"], "stop_reason": null, "stop_sequence": null,
        "usage": { "input_tokens": 1, "output_tokens": 1 } });
    [
        json!({ "type": "message_start", "message": message }),
        json!({ "type": "content_block_start", "index": 0, "content_block": block }),
        json!({ "type": "content_block_delta", "index": 0, "delta": delta }),
        json!({ "type": "content_block_stop", "index": 0 }),
        json!({ "type": "message_delta", "usage": { "output_tokens": 1 },
            "delta": { "stop_reason": stop, "stop_sequence": null } }),
        json!({ "type": "message_stop" }),
    ]
    .iter()
    .map(|event| {
        format!(
            "event: {}\ndata: {event}\n\n",
            event["type"].as_str().unwrap_or("")
        )
    })
    .collect()
}

fn openai(body: &Value) -> String {
    let (delta, stop) = match next_step(body) {
        Step::Call { id, name, input } => (
            json!({ "role": "assistant", "tool_calls": [{ "index": 0, "id": id,
                "type": "function",
                "function": { "name": name, "arguments": input.to_string() } }] }),
            "tool_calls",
        ),
        Step::Say(text) => (json!({ "role": "assistant", "content": text }), "stop"),
    };
    let chunk = |choices: Value, usage: Value| {
        json!({ "id": "chat_1", "object": "chat.completion.chunk", "created": 1,
            "model": body["model"], "choices": choices, "usage": usage })
    };
    let usage = json!({ "prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2 });
    let choice =
        |delta: Value, stop: Value| json!([{ "index": 0, "delta": delta, "finish_reason": stop }]);
    let mut text: String = [
        chunk(choice(delta, Value::Null), Value::Null),
        chunk(choice(json!({}), json!(stop)), Value::Null),
        chunk(json!([]), usage),
    ]
    .iter()
    .map(|chunk| format!("data: {chunk}\n\n"))
    .collect();
    text.push_str("data: [DONE]\n\n");
    text
}

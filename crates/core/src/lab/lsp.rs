//! Spike P0-5: relays messages between the UI and one language server on its stdin/stdout.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::Path;

use portable_pty::CommandBuilder;

use crate::sandbox::{Profile, Sandbox, SandboxedProcess, Stdio};

/// Dropping it ends the server.
pub struct LanguageServer {
    _process: SandboxedProcess,
}

impl LanguageServer {
    /// Returns the server and the way to write to it.
    pub fn start(
        command: CommandBuilder,
        send: impl Fn(String) + Send + 'static,
    ) -> io::Result<(Self, Box<dyn Write + Send>)> {
        let mut process = Sandbox::spawn(Profile::LanguageServer, command, Stdio::Pipes)?;
        let writer = process
            .writer
            .take()
            .ok_or_else(|| io::Error::other("no input"))?;
        if let Some(reader) = process.reader.take() {
            std::thread::spawn(move || {
                let mut reader = BufReader::new(reader);
                while let Ok(Some(message)) = read_message(&mut reader) {
                    send(message);
                }
            });
        }
        Ok((Self { _process: process }, writer))
    }

    /// The spike's server: `typescript-language-server`, or any script that speaks LSP when
    /// started by Node with `--stdio`. The path comes from the environment, never from the UI.
    pub fn lab_command(root: &Path) -> io::Result<CommandBuilder> {
        let script = std::env::var_os("AAKAAR_LAB_LSP")
            .ok_or_else(|| io::Error::other("AAKAAR_LAB_LSP is not set"))?;
        let mut command = CommandBuilder::new("node");
        command.arg(script);
        command.arg("--stdio");
        command.cwd(root);
        Ok(command)
    }
}

/// One message as the server expects it: its length in bytes, an empty line, the text.
pub fn frame(message: String) -> Vec<u8> {
    format!("Content-Length: {}\r\n\r\n{message}", message.len()).into_bytes()
}

/// Reads one message: headers, an empty line, then `Content-Length` bytes.
fn read_message(reader: &mut impl BufRead) -> io::Result<Option<String>> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().ok();
        }
    }
    let length: u64 = length.ok_or_else(|| io::Error::other("message without a length"))?;
    let mut body = String::new();
    if reader.take(length).read_to_string(&mut body)? as u64 != length {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(Some(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_messages_by_byte_length() {
        let input = "Content-Length: 4\r\n\r\n\"é\"content-type: x\r\nContent-Length: 2\r\n\r\n{}";
        let mut reader = io::Cursor::new(input);
        assert_eq!(read_message(&mut reader).unwrap().unwrap(), "\"é\"");
        assert_eq!(read_message(&mut reader).unwrap().unwrap(), "{}");
        assert!(read_message(&mut reader).unwrap().is_none());

        let mut cut_off = io::Cursor::new("Content-Length: 9\r\n\r\n{}");
        assert!(read_message(&mut cut_off).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn relays_both_ways() {
        // `cat` sends every framed message straight back.
        let (tx, rx) = std::sync::mpsc::channel();
        let echo = CommandBuilder::new("cat");
        let send = move |message| drop(tx.send(message));
        let (_server, mut input) = LanguageServer::start(echo, send).unwrap();
        input.write_all(&frame("{\"id\":1}".into())).unwrap();
        let reply = rx.recv_timeout(std::time::Duration::from_secs(5));
        assert_eq!(reply.unwrap(), "{\"id\":1}");
    }
}

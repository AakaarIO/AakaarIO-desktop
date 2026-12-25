//! The one place that starts child processes. A pass-through for now: tightening it later
//! (Architecture section 13) must not need a change anywhere else.

use std::io::{self, Read, Write};

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};

/// Who the process belongs to. Decides the restrictions once there are any.
#[derive(Debug, Clone, Copy)]
pub enum Profile {
    /// The user's own shell: never restricted, never used by the agent.
    UserShell,
}

pub struct Sandbox;

impl Sandbox {
    /// Starts a process on a new pseudo-terminal, as the leader of its own session.
    pub fn spawn(
        _profile: Profile,
        command: CommandBuilder,
        size: PtySize,
    ) -> io::Result<PtyProcess> {
        let pty = native_pty_system().openpty(size).map_err(other)?;
        let child = pty.slave.spawn_command(command).map_err(other)?;
        Ok(PtyProcess {
            reader: Some(pty.master.try_clone_reader().map_err(other)?),
            writer: pty.master.take_writer().map_err(other)?,
            master: pty.master,
            child: Some(child),
        })
    }
}

fn other(error: impl std::fmt::Display) -> io::Error {
    io::Error::other(error.to_string())
}

/// Dropping this ends the process and everything else in its session.
pub struct PtyProcess {
    pub reader: Option<Box<dyn Read + Send>>,
    pub writer: Box<dyn Write + Send>,
    pub master: Box<dyn MasterPty + Send>,
    child: Option<Box<dyn Child + Send + Sync>>,
}

impl PtyProcess {
    #[cfg(test)]
    pub fn id(&self) -> Option<u32> {
        self.child.as_ref().and_then(|child| child.process_id())
    }
}

impl Drop for PtyProcess {
    fn drop(&mut self) {
        let Some(mut child) = self.child.take() else {
            return;
        };
        // Its own thread: the grace period must not block the caller.
        std::thread::spawn(move || {
            #[cfg(target_os = "linux")]
            if let Some(leader) = child.process_id() {
                use rustix::process::Signal;
                // Jobs have their own process groups, so signal the session, not one group.
                signal_session(leader, Signal::HUP);
                std::thread::sleep(std::time::Duration::from_millis(300));
                signal_session(leader, Signal::KILL);
            }
            let _ = child.kill();
            let _ = child.wait();
        });
    }
}

#[cfg(target_os = "linux")]
fn signal_session(leader: u32, signal: rustix::process::Signal) {
    for pid in session_members(leader) {
        let _ = rustix::process::kill_process(pid, signal);
    }
}

/// Reads `/proc` instead of calling rustix's `getsid`, which is unsound for kernel threads:
/// their session is 0 and it builds a non-zero type from that.
#[cfg(target_os = "linux")]
pub fn session_members(leader: u32) -> Vec<rustix::process::Pid> {
    let in_session = |pid: &i32| {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        // "pid (name) state parent group session …", and the name may contain anything.
        let session = stat
            .rsplit_once(')')
            .and_then(|(_, rest)| rest.split_whitespace().nth(3));
        session == Some(leader.to_string().as_str())
    };
    let entries = std::fs::read_dir("/proc").into_iter().flatten().flatten();
    entries
        .filter_map(|entry| entry.file_name().to_str()?.parse().ok())
        .filter(in_session)
        .filter_map(rustix::process::Pid::from_raw)
        .collect()
}

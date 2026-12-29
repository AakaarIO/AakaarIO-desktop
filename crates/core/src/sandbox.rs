//! The one place that starts child processes. A pass-through for now: tightening it later
//! (Architecture section 13) must not need a change anywhere else.

use std::io::{self, Read, Write};
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::Duration;

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};

/// Who the process belongs to. Decides the restrictions once there are any.
#[derive(Debug, Clone, Copy)]
pub enum Profile {
    /// The user's own shell: never restricted, never used by the agent.
    UserShell,
    /// Runs the project's own code and serves its pages.
    DevServer,
    /// Fetches the project's dependencies.
    Install,
    /// Reads the project and its dependencies.
    #[cfg(feature = "lab")]
    LanguageServer,
}

pub enum Stdio {
    /// A new pseudo-terminal; the process leads its own session.
    Pty(PtySize),
    /// Plain pipes, with stderr passed on; the process leads its own group.
    #[cfg(feature = "lab")]
    Pipes,
    /// No input; output and errors in two pipes. The process leads its own group.
    Output,
}

pub struct Sandbox;

impl Sandbox {
    pub fn spawn(
        _profile: Profile,
        command: CommandBuilder,
        stdio: Stdio,
    ) -> io::Result<SandboxedProcess> {
        match stdio {
            Stdio::Pty(size) => {
                let pty = native_pty_system().openpty(size).map_err(other)?;
                let child = pty.slave.spawn_command(command).map_err(other)?;
                Ok(SandboxedProcess {
                    #[cfg(windows)]
                    job: job_of(&*child)?,
                    reader: Some(pty.master.try_clone_reader().map_err(other)?),
                    writer: Some(pty.master.take_writer().map_err(other)?),
                    pty: Some(pty.master),
                    errors: None,
                    child: Some(child),
                })
            }
            pipes => {
                let mut argv = command.get_argv().iter();
                let program = argv.next().ok_or_else(|| other("no program to start"))?;
                let mut plain = std::process::Command::new(program);
                plain.args(argv).envs(command.iter_extra_env_as_str());
                plain.stdout(std::process::Stdio::piped());
                if matches!(pipes, Stdio::Output) {
                    plain.stdin(std::process::Stdio::null());
                    plain.stderr(std::process::Stdio::piped());
                } else {
                    plain.stdin(std::process::Stdio::piped());
                }
                if let Some(dir) = command.get_cwd() {
                    plain.current_dir(dir);
                }
                #[cfg(unix)]
                std::os::unix::process::CommandExt::process_group(&mut plain, 0);
                #[cfg(windows)]
                {
                    // Or Windows opens a console window for it.
                    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                    std::os::windows::process::CommandExt::creation_flags(
                        &mut plain,
                        CREATE_NO_WINDOW,
                    );
                }
                let mut child = plain.spawn()?;
                #[cfg(windows)]
                let job = job_of(&child)?;
                Ok(SandboxedProcess {
                    #[cfg(windows)]
                    job,
                    reader: child.stdout.take().map(|pipe| Box::new(pipe) as _),
                    errors: child.stderr.take().map(|pipe| Box::new(pipe) as _),
                    writer: child.stdin.take().map(|pipe| Box::new(pipe) as _),
                    pty: None,
                    child: Some(Box::new(child)),
                })
            }
        }
    }
}

fn other(error: impl std::fmt::Display) -> io::Error {
    io::Error::other(error.to_string())
}

/// How many processes are being ended now.
static ENDING: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());

/// What gets the hang-up signal has this long to end by itself.
#[cfg(target_os = "linux")]
const GRACE: Duration = Duration::from_millis(300);

/// Waits until every process that was dropped is gone, but not for longer than `limit`.
pub fn wait_until_ended(limit: Duration) {
    let (ending, changed) = &ENDING;
    let count = ending.lock().unwrap_or_else(PoisonError::into_inner);
    let _ = changed.wait_timeout_while(count, limit, |count| *count > 0);
}

/// A job that holds the process and everything it starts from now on. Windows ends them all when
/// the last handle to the job is closed, so also when this app crashes.
#[cfg(windows)]
fn job_of(child: &dyn Child) -> io::Result<win32job::Job> {
    let start = || {
        let mut limits = win32job::ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();
        let job = win32job::Job::create_with_limit_info(&limits).map_err(other)?;
        let handle = child.as_raw_handle();
        let handle = handle.ok_or_else(|| other("the process has no handle"))?;
        job.assign_process(handle as isize).map_err(other)?;
        Ok(job)
    };
    // Without its job nothing would end what it starts, so it may not go on.
    start().inspect_err(|_| drop(child.clone_killer().kill()))
}

/// Dropping this ends the process and everything else in its session, group or job.
pub struct SandboxedProcess {
    // The first field, so that it is dropped before `pty`: closing a pseudo-terminal can wait for
    // the programs in it.
    #[cfg(windows)]
    #[cfg_attr(not(test), expect(dead_code, reason = "it only has to be held"))]
    job: win32job::Job,
    pub reader: Option<Box<dyn Read + Send>>,
    /// Only with [`Stdio::Output`]; elsewhere errors are in the output or passed on.
    pub errors: Option<Box<dyn Read + Send>>,
    pub writer: Option<Box<dyn Write + Send>>,
    pub pty: Option<Box<dyn MasterPty + Send>>,
    child: Option<Box<dyn Child + Send + Sync>>,
}

impl SandboxedProcess {
    #[cfg(all(test, target_os = "linux"))]
    pub fn id(&self) -> Option<u32> {
        self.child.as_ref().and_then(|child| child.process_id())
    }

    /// It and everything it started that is still there.
    #[cfg(all(test, windows))]
    pub fn family(&self) -> Vec<usize> {
        self.job.query_process_id_list().unwrap()
    }

    /// None while it runs.
    pub fn exit_code(&mut self) -> Option<u32> {
        let ended = self.child.as_mut()?.try_wait().ok()?;
        ended.map(|status| status.exit_code())
    }

    /// Runs `then` once the process has ended by itself or was ended. On Windows the reader of a
    /// pseudo-terminal does not notice that.
    #[cfg(windows)]
    pub fn when_ended(&mut self, then: impl FnOnce() + Send + 'static) {
        if let Some(mut child) = self.child.take() {
            std::thread::spawn(move || {
                let _ = child.wait();
                then();
            });
        }
    }
}

impl Drop for SandboxedProcess {
    fn drop(&mut self) {
        let Some(mut child) = self.child.take() else {
            return;
        };
        let change = |by: isize| {
            let (ending, changed) = &ENDING;
            let mut count = ending.lock().unwrap_or_else(PoisonError::into_inner);
            *count = count.saturating_add_signed(by);
            changed.notify_all();
        };
        change(1);
        // Its own thread: the grace period must not block the caller.
        std::thread::spawn(move || {
            #[cfg(target_os = "linux")]
            if let Some(leader) = child.process_id() {
                use rustix::process::Signal;
                // A shell's jobs have their own groups, so one group is not enough.
                signal_family(leader, Signal::HUP);
                if !ends_within(GRACE, leader, &mut *child) {
                    signal_family(leader, Signal::KILL);
                    ends_within(GRACE, leader, &mut *child);
                }
            }
            // Not if it is gone: another process may have its number by now.
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
                let _ = child.wait();
            }
            change(-1);
        });
    }
}

#[cfg(target_os = "linux")]
fn ends_within(limit: Duration, leader: u32, child: &mut dyn Child) -> bool {
    let end = std::time::Instant::now() + limit;
    loop {
        // Asking also removes a leader that has ended from the list of processes.
        let _ = child.try_wait();
        if family_of(leader).is_empty() {
            return true;
        }
        if std::time::Instant::now() >= end {
            return false;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(target_os = "linux")]
fn signal_family(leader: u32, signal: rustix::process::Signal) {
    for pid in family_of(leader) {
        let _ = rustix::process::kill_process(pid, signal);
    }
}

/// Every process in the session or the process group that `leader` started.
/// Reads `/proc` instead of calling rustix's `getsid`, which is unsound for kernel threads:
/// their session is 0 and it builds a non-zero type from that.
#[cfg(target_os = "linux")]
pub fn family_of(leader: u32) -> Vec<rustix::process::Pid> {
    let leader = leader.to_string();
    let belongs = |pid: &i32| {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        // "pid (name) state parent group session …", and the name may contain anything.
        let fields = stat.rsplit_once(')').map_or("", |(_, rest)| rest);
        let mut group_and_session = fields.split_whitespace().skip(2).take(2);
        group_and_session.any(|id| id == leader)
    };
    let entries = std::fs::read_dir("/proc").into_iter().flatten().flatten();
    entries
        .filter_map(|entry| entry.file_name().to_str()?.parse().ok())
        .filter(belongs)
        .filter_map(rustix::process::Pid::from_raw)
        .collect()
}

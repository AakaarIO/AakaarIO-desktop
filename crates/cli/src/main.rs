#[cfg(debug_assertions)]
mod serve;

use std::process::ExitCode;

use aakaar_core::{Core, Error};
use clap::{Parser, Subcommand};

/// AakaarIO from the command line.
#[derive(Parser)]
#[command(name = "aakaar", version)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Print app information and check the database.
    Doctor,
    /// Serve the core to a browser over a local WebSocket (development builds only).
    #[cfg(debug_assertions)]
    Serve {
        /// Port on 127.0.0.1; 0 picks a free one.
        #[arg(long, default_value_t = 0)]
        port: u16,
    },
}

fn main() -> ExitCode {
    let result = match Cli::parse().command {
        Command::Doctor => doctor(),
        #[cfg(debug_assertions)]
        Command::Serve { port } => serve::run(port),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn doctor() -> Result<(), Error> {
    let core = Core::open_default()?;
    let info = core.app_info();
    println!("version   {}", info.version);
    println!("system    {} {}", info.os, info.arch);
    println!("data dir  {}", info.data_dir);
    println!("database  ok, schema version {}", core.check_database()?);
    Ok(())
}

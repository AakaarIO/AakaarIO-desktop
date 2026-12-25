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
}

fn main() -> ExitCode {
    let result = match Cli::parse().command {
        Command::Doctor => doctor(),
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

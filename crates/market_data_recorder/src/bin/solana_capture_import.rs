use anyhow::{Result, bail};
use std::{env, path::Path};

fn main() -> Result<()> {
    eprintln!("{}", monte_core::startup_line!());
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [input, root] = args.as_slice() else {
        bail!("Usage: solana_capture_import <capture.jsonl> <new-offline-archive-root>");
    };
    let (accepted, unsupported) = monte_market_data::solana_capture::import_sparse_capture(
        Path::new(input),
        Path::new(root),
    )?;
    println!(
        "archived {accepted} unique finalized observations; excluded {unsupported} unsupported observations"
    );
    Ok(())
}

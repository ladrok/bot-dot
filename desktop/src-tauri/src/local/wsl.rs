//! botdot on this PC: a WSL2 distribution of its own, `botdot` (Ubuntu 24.04, systemd on), which never touches the
//! owner's other distributions or `.wslconfig` (#879).

use super::{install_script, run, Installed, VM};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use tauri::AppHandle;

/// No console window for any command the app runs.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const IMAGE: &str = "Ubuntu-24.04";
/// The distribution's own `wsl.conf`: systemd on, and none of Windows' drives or programs, which the account's Linux
/// user would otherwise reach as the owner (#879).
const WSL_CONF: &str = "[boot]\nsystemd=true\n\n[automount]\nenabled=false\nmountFsTab=false\n\n[interop]\nenabled=false\nappendWindowsPath=false\n";
/// The sign-in's start of the distribution, in the user's Run key.
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "botdot-vm";

/// This PC can hold the distribution: its size is WSL's own, half the memory unless the owner's `.wslconfig` says
/// otherwise, and the account alone takes 5 GiB of it.
#[derive(PartialEq, Debug)]
pub struct Size;

const GIB: u64 = 1 << 30;
/// PowerShell's answer about this PC, a `name=bytes` line each: a memory value Windows doesn't give is 0.
const MEASURE: &str = "'installed=' + [uint64](Get-CimInstance Win32_PhysicalMemory | Measure-Object Capacity -Sum).Sum; \
    'usable=' + [uint64](Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory; \
    'free=' + [uint64][IO.DriveInfo]::new($env:LOCALAPPDATA).AvailableFreeSpace";

/// The size of the PC that gave this answer to `MEASURE`.
fn sized(answer: &str) -> Option<Size> {
    let bytes = |name: &str| {
        let value = answer.lines().find_map(|line| line.trim().strip_prefix(name)?.strip_prefix('='))?;
        value.parse::<u64>().ok().filter(|&bytes| bytes > 0)
    };
    let enough_memory = match bytes("installed") {
        Some(installed) => installed >= 16 * GIB,
        // Usable memory is the installed less what the firmware and graphics keep: 15.3 to 16 GiB on a 16 GB PC (#2640).
        None => (bytes("usable")? + GIB / 2) / GIB >= 15,
    };
    (enough_memory && bytes("free")? >= 40 * GIB).then_some(Size)
}

// A distribution with no `wsl.exe` left stops in seconds; `dbus-launch` leaves a process that keeps it running, and
// returns at once (#879). The headless console shows no window at sign-in.
fn keepalive(windows: &str) -> String {
    format!(r"{windows}\System32\conhost.exe --headless wsl.exe -d {VM} --exec dbus-launch true")
}

fn has_distribution(listed: &str) -> bool {
    listed.lines().any(|line| line.trim().trim_start_matches('\u{feff}') == VM)
}

fn quiet(program: &str) -> Command {
    let mut command = Command::new(program);
    command.stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW);
    command
}

// wsl.exe's own messages in UTF-8, as the distribution's are.
fn wsl() -> Command {
    let mut command = quiet("wsl.exe");
    command.env("WSL_UTF8", "1");
    command
}

fn succeeds(command: &mut Command) -> bool {
    command.stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|status| status.success())
}

fn as_root(args: &[&str]) -> Command {
    let mut command = wsl();
    command.args(["-d", VM, "-u", "root", "--cd", "/", "--exec"]).args(args);
    command
}

pub struct Wsl;

impl Wsl {
    pub fn of(_app: &AppHandle) -> Option<Self> {
        Some(Self)
    }

    /// `None` on a PC with too little memory or disk.
    pub fn size(&self) -> Option<Size> {
        let said = quiet("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", MEASURE]).output().ok()?;
        sized(&String::from_utf8_lossy(&said.stdout))
    }

    fn has_wsl() -> bool {
        succeeds(wsl().arg("--status"))
    }

    /// WSL itself: `true` when it is there, `false` once Windows installed it and must restart. The one administrator
    /// prompt is Windows' own.
    pub fn prepare(&self, mut said: impl FnMut(&str)) -> Result<bool, Vec<String>> {
        if Self::has_wsl() {
            return Ok(true);
        }
        said("Installing WSL");
        let elevated = "$p = Start-Process -FilePath wsl.exe -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait -PassThru; exit $p.ExitCode";
        let mut command = quiet("powershell.exe");
        command.args(["-NoProfile", "-NonInteractive", "-Command", elevated]);
        run(command, &mut said).map(|_| false)
    }

    fn exists(&self) -> bool {
        wsl().args(["--list", "--quiet"]).output().is_ok_and(|said| has_distribution(&String::from_utf8_lossy(&said.stdout)))
    }

    // Written once, then the distribution restarts to read it.
    fn configure(&self, said: &mut impl FnMut(&str)) -> Result<(), Vec<String>> {
        let kept = as_root(&["cat", "/etc/wsl.conf"]).output().map(|said| String::from_utf8_lossy(&said.stdout).into_owned()).unwrap_or_default();
        if kept == WSL_CONF {
            return Ok(());
        }
        run(as_root(&["sh", "-c", &format!("printf '%s' '{WSL_CONF}' > /etc/wsl.conf")]), said)?;
        let mut stop = wsl();
        stop.args(["--terminate", VM]);
        run(stop, said).map(|_| ())
    }

    /// The distribution, its start at sign-in and botdot in it, from nothing or from where a setup stopped. A rerun of
    /// the installer keeps the account and its passkey.
    pub fn set_up(&self, _size: &Size, port: u16, mut said: impl FnMut(&str)) -> Result<Installed, Vec<String>> {
        if !self.exists() {
            let mut install = wsl();
            install.args(["--install", IMAGE, "--name", VM, "--no-launch"]);
            run(install, &mut said)?;
        }
        self.configure(&mut said)?;
        self.keep_agent().map_err(|e| vec![e.to_string()])?;
        // WSL gives every command a terminal, even with no window, and the installer would wait there for answers: in a
        // session of its own it has none, and takes them from `yes`.
        let script = install_script(port, "");
        let installed = run(as_root(&["setsid", "--wait", "sh", "-c", &script]), &mut said)?;
        self.wake();
        installed.ok_or_else(|| vec!["The installer ended without its last line.".to_string()])
    }

    /// The distribution's start at sign-in, written again on each start of the app.
    pub fn keep_agent(&self) -> std::io::Result<()> {
        let windows = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
        let status = quiet("reg.exe").args(["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", &keepalive(&windows), "/f"]).stdout(Stdio::null()).status()?;
        status.success().then_some(()).ok_or_else(|| std::io::Error::other("reg add"))
    }

    /// Starts the distribution when it isn't running, as the sign-in would, and keeps it running.
    pub fn wake(&self) -> bool {
        succeeds(wsl().args(["-d", VM, "--exec", "dbus-launch", "true"]))
    }

    /// Asks root's step for an update, as the admin page does on a server (ADR 136).
    pub fn update(&self) -> bool {
        succeeds(&mut as_root(&["touch", "/var/lib/botdot/front-door/requests/UPDATE"]))
    }

    /// The start at sign-in and the distribution, with its disk.
    pub fn remove(&self) -> bool {
        let _ = succeeds(quiet("reg.exe").args(["delete", RUN_KEY, "/v", RUN_VALUE, "/f"]));
        !self.exists() || succeeds(wsl().args(["--unregister", VM]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(installed: u64, usable: u64, free: u64) -> String {
        format!("installed={installed}\r\nusable={usable}\r\nfree={free}\r\n")
    }

    #[test]
    fn a_small_pc_gets_no_botdot() {
        assert_eq!(sized(&answer(32 * GIB, 32 * GIB, 400 * GIB)), Some(Size));
        assert_eq!(sized(&answer(16 * GIB, 16 * GIB, 40 * GIB)), Some(Size));
        assert_eq!(sized(&answer(8 * GIB, 8 * GIB, 400 * GIB)), None, "WSL takes half the memory, and the account alone 5 GiB of it");
        assert_eq!(sized(&answer(12 * GIB, 12 * GIB, 400 * GIB)), None);
        assert_eq!(sized(&answer(0, 12 * GIB, 400 * GIB)), None);
        assert_eq!(sized(&answer(32 * GIB, 32 * GIB, 40 * GIB - 1)), None);
    }

    // `TotalPhysicalMemory` of seven real 16 GB PCs, from public bug reports (#2640).
    #[test]
    fn a_16_gb_pc_is_enough_whatever_its_firmware_keeps() {
        for usable in [17179398144, 17108983808, 17086795776, 17080897536, 16890978304, 16839331840, 16479051776] {
            assert_eq!(sized(&answer(16 * GIB, usable, 400 * GIB)), Some(Size), "{usable} usable of 16 GiB installed");
            assert_eq!(sized(&answer(0, usable, 400 * GIB)), Some(Size), "{usable} usable, installed not said");
        }
    }

    #[test]
    fn a_pc_that_says_nothing_of_itself_gets_no_botdot() {
        assert_eq!(sized(""), None);
        assert_eq!(sized("installed=0\r\nusable=0\r\nfree=0\r\n"), None);
        assert_eq!(sized("installed=17179869184\r\n"), None, "no free space said");
        assert_eq!(sized("free=429496729600\r\n"), None, "no memory said");
    }

    #[test]
    fn the_sign_in_keeps_the_apps_own_distribution_running_with_no_window() {
        assert_eq!(keepalive(r"C:\Windows"), r"C:\Windows\System32\conhost.exe --headless wsl.exe -d botdot --exec dbus-launch true");
    }

    #[test]
    fn only_the_distribution_named_botdot_is_the_apps() {
        assert!(has_distribution("Ubuntu-24.04\r\nbotdot\r\n"));
        assert!(has_distribution("\u{feff}botdot\n"));
        assert!(!has_distribution("Ubuntu-24.04\nbotdot-old\n"));
    }

    #[test]
    fn the_distribution_keeps_away_from_windows() {
        assert!(WSL_CONF.contains("[boot]\nsystemd=true"));
        assert!(WSL_CONF.contains("[automount]\nenabled=false"));
        assert!(WSL_CONF.contains("[interop]\nenabled=false\nappendWindowsPath=false"));
        assert!(!WSL_CONF.contains('\''), "it goes in single quotes");
    }
}

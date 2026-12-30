# Runs a command that can open no connection: python3 -I -c <this file> <command> [argument...]
# The broker starts the try of a Board app's scripts with it (ADR 379). A seccomp filter, which every process the command starts
# inherits and none can take off, answers socket(2) and io_uring_setup(2) (which could open one without it) with "not permitted".
# What the command was handed (stdin, stdout, stderr) stays open. Without the filter the command is not started.
import ctypes
import os
import struct
import sys

PR_SET_NO_NEW_PRIVS = 38
PR_SET_SECCOMP = 22
SECCOMP_MODE_FILTER = 2
KILL, REFUSE, ALLOW = 0x80000000, 0x00050000 | 1, 0x7FFF0000  # 1: EPERM
IO_URING_SETUP = 425
# machine -> (the kernel's name of its system call table, the number of socket(2) in it)
MACHINES = {'x86_64': (0xC000003E, 41), 'aarch64': (0xC00000B7, 198)}

LOAD, EQUAL, AT_LEAST, RETURN = 0x20, 0x15, 0x35, 0x06


def step(code, value, yes=0, no=0):
    return struct.pack('HBBI', code, yes, no, value)


arch, socket = MACHINES[os.uname().machine]
rules = b''.join([
    step(LOAD, 4),                     # the table the call is made in
    step(EQUAL, arch, 1, 0), step(RETURN, KILL),
    step(LOAD, 0),                     # the number of the call
    step(AT_LEAST, 0x40000000, 2, 0),  # x86's second way to number the same calls
    step(EQUAL, socket, 1, 0),
    step(EQUAL, IO_URING_SETUP, 0, 1),
    step(RETURN, REFUSE),
    step(RETURN, ALLOW),
])


class Program(ctypes.Structure):
    _fields_ = [('length', ctypes.c_ushort), ('rules', ctypes.c_char_p)]


libc = ctypes.CDLL(None, use_errno=True)
program = Program(len(rules) // 8, rules)
if libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) or libc.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ctypes.byref(program), 0, 0):
    sys.exit('no-network: ' + os.strerror(ctypes.get_errno()))
os.execv(sys.argv[1], sys.argv[1:])

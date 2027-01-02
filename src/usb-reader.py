"""Bounded POSIX serial bridge for the extension host, using only Python 3."""
import fcntl
import os
import select
import sys
import termios
import tty
import time


def read_port(path, baud, sync):
    fd = os.open(path, (os.O_RDWR if sync else os.O_RDONLY) | os.O_NOCTTY | os.O_NONBLOCK)
    try:
        # Keep another serial monitor from consuming a partial stream.
        fcntl.ioctl(fd, termios.TIOCEXCL)
        saved = termios.tcgetattr(fd)
        try:
            tty.setraw(fd, termios.TCSANOW)
            attrs = termios.tcgetattr(fd)
            attrs[4] = attrs[5] = getattr(termios, "B" + baud)
            attrs[2] |= termios.CLOCAL | termios.CREAD
            attrs[2] &= ~getattr(termios, "CRTSCTS", 0)
            termios.tcsetattr(fd, termios.TCSANOW, attrs)
            termios.tcflush(fd, termios.TCIFLUSH)
            # Boards can drain a queued transmit buffer just after the host opens.
            live_after = time.monotonic() + 0.35
            pending = b''
            while True:
                ready, writable, _ = select.select([0, fd], [fd] if pending else [], [])
                if 0 in ready:
                    data = os.read(0, 512)
                    if not data or not sync:
                        return
                    if len(pending) + len(data) > 1024:
                        return
                    pending += data
                if writable:
                    pending = pending[os.write(fd, pending):]
                if fd not in ready:
                    continue
                chunk = os.read(fd, 4096)
                if not chunk:
                    break
                if time.monotonic() < live_after:
                    continue
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
        finally:
            termios.tcsetattr(fd, termios.TCSANOW, saved)
    finally:
        os.close(fd)


try:
    read_port(sys.argv[1], sys.argv[2], sys.argv[3:] == ["sync"])
except (OSError, termios.error, AttributeError):
    sys.exit(1)

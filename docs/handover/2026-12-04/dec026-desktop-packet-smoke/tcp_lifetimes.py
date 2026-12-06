"""Assign captured TCP packets to sequential lifetimes of a loopback tuple."""
from dataclasses import dataclass, field

FIN, SYN, RST, ACK = 1, 2, 4, 16
MASK = 0xffffffff


class CaptureAmbiguity(ValueError):
    """The capture cannot safely distinguish connections."""


@dataclass
class Lifetime:
    id: int
    initiator: tuple
    started_at: int
    last_at: int
    initial: dict = field(default_factory=dict)
    high_water: dict = field(default_factory=dict)
    fin_end: dict = field(default_factory=dict)
    fin_acked: set = field(default_factory=set)
    reset: bool = False

    @property
    def closed(self):
        return self.reset or len(self.fin_acked) == 2

    def contains_sequence(self, direction, seq):
        return (direction in self.initial
                and ((seq - self.initial[direction]) & MASK) <= self.high_water.get(direction, 0))

    def contains_ack(self, direction, seq, ack, length):
        reverse = direction[::-1]
        if direction not in self.initial or reverse not in self.initial:
            return False
        seq_offset = (seq - self.initial[direction]) & MASK
        ack_offset = (ack - self.initial[reverse]) & MASK
        high_water = self.high_water.get(direction, 0)
        empty_keepalive = not length and seq_offset == MASK and high_water == 0
        return (seq_offset <= high_water or empty_keepalive) and ack_offset <= self.high_water.get(reverse, 0)

    def observe(self, direction, time_us, seq, ack, flags, length):
        reverse = direction[::-1]
        if time_us < self.last_at:
            raise CaptureAmbiguity('TCP capture time moved backwards within a lifetime')
        if flags & SYN:
            if flags & ACK and (direction == self.initiator
                                or ack != self.initial.get(reverse)):
                raise CaptureAmbiguity('SYN-ACK does not acknowledge the current opener')
            if not flags & ACK and direction != self.initiator:
                raise CaptureAmbiguity('Simultaneous TCP open is unsupported')
            initial = (seq + 1) & MASK
            if self.initial.setdefault(direction, initial) != initial:
                raise CaptureAmbiguity('TCP handshake sequence changed within a lifetime')
        if length or flags & FIN:
            if direction not in self.initial:
                raise CaptureAmbiguity('TCP data or FIN precedes its directional SYN')
            offset = (seq - self.initial[direction]) & MASK
            if offset >= 2**31:
                raise CaptureAmbiguity('TCP sequence is outside the current lifetime')
            self.high_water[direction] = max(self.high_water.get(direction, 0),
                                             offset + length + bool(flags & FIN))
        if flags & FIN:
            end = (seq + length + 1) & MASK
            if self.fin_end.setdefault(direction, end) != end:
                raise CaptureAmbiguity('TCP FIN sequence changed within a lifetime')
        if flags & ACK and not flags & (SYN | RST) and not self.contains_ack(direction, seq, ack, length):
            raise CaptureAmbiguity('TCP ACK is outside the current lifetime')
        if flags & ACK and reverse in self.fin_end and ack == self.fin_end[reverse]:
            self.fin_acked.add(reverse)
        if flags & RST:
            initial = self.initial.get(direction)
            if initial is None:
                if not flags & ACK or ack != self.initial.get(reverse):
                    raise CaptureAmbiguity('Unassociated TCP reset before handshake')
            elif not self.contains_sequence(direction, seq):
                raise CaptureAmbiguity('TCP reset is outside the observed sequence range')
            self.reset = True
        self.last_at = time_us


class TcpLifetimes:
    def __init__(self):
        self.by_tuple = {}
        self.next_id = 0

    def observe(self, direction, time_us, seq, ack, flags, length):
        key = tuple(sorted(direction))
        lifetimes = self.by_tuple.setdefault(key, [])
        opening = bool(flags & SYN and not flags & (ACK | FIN | RST))
        previous = lifetimes[-1] if lifetimes else None
        if not previous or (opening and previous.closed):
            if not opening:
                raise CaptureAmbiguity('TCP lifetime has no opening SYN')
            if previous and (time_us <= previous.last_at
                             or previous.initial.get(direction) == (seq + 1) & MASK):
                raise CaptureAmbiguity('Reused TCP tuple has an ambiguous opening SYN')
            self.next_id += 1
            previous = Lifetime(self.next_id, direction, time_us, time_us)
            lifetimes.append(previous)
        elif opening and (previous.initiator != direction
                          or previous.initial[direction] != (seq + 1) & MASK):
            raise CaptureAmbiguity('New TCP SYN precedes verified closure')
        if flags & ACK and not flags & SYN:
            if any(flow.contains_ack(direction, seq, ack, length) for flow in lifetimes[:-1]):
                raise CaptureAmbiguity('TCP ACK could belong to an earlier lifetime')
        if flags & RST and not flags & ACK:
            if any(flow.contains_sequence(direction, seq) for flow in lifetimes[:-1]):
                raise CaptureAmbiguity('TCP reset could belong to an earlier lifetime')
        previous.observe(direction, time_us, seq, ack, flags, length)
        return previous.id

    def match(self, direction, observed_at, closed_at):
        """Use a socket accept/connect timestamp and bounded observation window."""
        if closed_at is None or observed_at > closed_at:
            raise CaptureAmbiguity('Socket has no closed observation window')
        candidates = [
            flow for flow in self.by_tuple.get(tuple(sorted(direction)), ())
            if flow.closed and flow.started_at <= observed_at <= flow.last_at
        ]
        if len(candidates) != 1:
            raise CaptureAmbiguity('Socket does not map to exactly one TCP lifetime')
        return candidates[0].id

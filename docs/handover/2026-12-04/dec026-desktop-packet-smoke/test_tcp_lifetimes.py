import io
import socket
import struct
import unittest

from tcp_lifetimes import ACK, FIN, RST, SYN, CaptureAmbiguity, TcpLifetimes

from tcp_packet_capture import read_tcp_capture, take_connection

CLIENT = (('::1', 12345), ('::1', 443))
SERVER = CLIENT[::-1]


class TcpLifetimeTest(unittest.TestCase):
    def setUp(self):
        self.tracker = TcpLifetimes()

    def handshake(self, time, client, server):
        send = self.tracker.observe
        flow = send(CLIENT, time, client, 0, SYN, 0)
        self.assertEqual(send(CLIENT, time + 1, client, 0, SYN, 0), flow)
        self.assertEqual(send(SERVER, time + 2, server, client + 1, SYN | ACK, 0), flow)
        self.assertEqual(send(CLIENT, time + 3, client + 1, server + 1, ACK, 0), flow)
        return flow

    def test_sequential_reuse_with_syn_retransmissions_and_graceful_close(self):
        first = self.handshake(10, 100, 800)
        send = self.tracker.observe
        self.assertEqual(send(CLIENT, 14, 101, 801, ACK, 5), first)
        send(CLIENT, 15, 106, 801, FIN | ACK, 0)
        send(SERVER, 16, 801, 107, FIN | ACK, 0)
        send(CLIENT, 17, 107, 802, ACK, 0)
        second = self.handshake(20, 900, 100)
        self.assertNotEqual(first, second)
        self.assertEqual(send(SERVER, 25, 101, 901, ACK, 7), second)
        self.assertEqual(send(CLIENT, 26, 901, 108, RST | ACK, 0), second)

        self.assertEqual(self.tracker.match(SERVER, 13, 18), first)
        self.assertEqual(self.tracker.match(CLIENT, 23, 28), second)
        with self.assertRaises(CaptureAmbiguity):
            self.tracker.match(CLIENT, 19, 28)

    def test_new_syn_without_verified_close_fails(self):
        self.handshake(10, 100, 800)
        self.tracker.observe(CLIENT, 14, 101, 801, FIN | ACK, 0)
        with self.assertRaisesRegex(CaptureAmbiguity, 'precedes verified closure'):
            self.tracker.observe(CLIENT, 19, 201, 0, SYN, 0)

    def test_late_old_syn_ack_cannot_attach_to_new_connection(self):
        self.handshake(10, 100, 800)
        self.tracker.observe(CLIENT, 14, 101, 801, RST | ACK, 0)
        self.tracker.observe(CLIENT, 20, 500, 0, SYN, 0)
        with self.assertRaisesRegex(CaptureAmbiguity, 'current opener'):
            self.tracker.observe(SERVER, 21, 800, 101, SYN | ACK, 0)

    def test_late_old_ack_cannot_attach_to_new_connection(self):
        self.handshake(10, 100, 800)
        self.tracker.observe(CLIENT, 14, 101, 801, RST | ACK, 0)
        new_flow = self.handshake(20, 500, 300)
        with self.assertRaisesRegex(CaptureAmbiguity, 'ACK could belong to an earlier lifetime'):
            self.tracker.observe(CLIENT, 24, 101, 801, ACK, 0)
        self.assertEqual(self.tracker.observe(CLIENT, 25, 501, 301, ACK, 0), new_flow)

    def test_ackless_reset_cannot_close_a_reused_tuple_with_overlapping_sequences(self):
        self.handshake(10, 100, 800)
        send = self.tracker.observe
        send(CLIENT, 14, 101, 801, ACK, 20)
        send(CLIENT, 15, 121, 0, RST, 0)
        self.handshake(20, 110, 2000)
        send(CLIENT, 24, 111, 2001, ACK, 10)
        with self.assertRaisesRegex(CaptureAmbiguity, 'reset could belong to an earlier lifetime'):
            send(CLIENT, 25, 121, 0, RST, 0)

    def test_reset_from_different_sequence_does_not_close_current_lifetime(self):
        self.handshake(10, 100, 800)
        with self.assertRaisesRegex(CaptureAmbiguity, 'outside the observed'):
            self.tracker.observe(CLIENT, 14, 201, 801, RST | ACK, 0)


def make_pcap(records):
    output = io.BytesIO()
    output.write(struct.pack('<IHHIIII', 0xa1b2c3d4, 2, 4, 0, 0, 160, 1))
    for time_us, direction, seq, ack, flags, length in records:
        (src, sport), (dst, dport) = direction
        tcp = struct.pack('!HHIIBBHHH', sport, dport, seq, ack, 0x50, flags, 0, 0, 0)
        ip = struct.pack('!IHBB', 0x60000000, len(tcp) + length, 6, 64)
        ip += socket.inet_pton(socket.AF_INET6, src) + socket.inet_pton(socket.AF_INET6, dst)
        packet = bytes(12) + bytes.fromhex('86dd') + ip + tcp + bytes(length)
        output.write(struct.pack('<IIII', 0, time_us, len(packet), len(packet)))
        output.write(packet)
    output.seek(0)
    return output


class PacketCaptureTest(unittest.TestCase):
    def records(self):
        return [
            (10, CLIENT, 100, 0, SYN, 0),
            (11, CLIENT, 100, 0, SYN, 0),
            (12, SERVER, 800, 101, SYN | ACK, 0),
            (13, CLIENT, 101, 801, ACK, 5),
            (14, CLIENT, 101, 801, ACK, 5),
            (15, CLIENT, 106, 801, FIN | ACK, 0),
            (16, SERVER, 801, 107, FIN | ACK, 0),
            (17, CLIENT, 107, 802, ACK, 0),
            (20, CLIENT, 900, 0, SYN, 0),
            (21, SERVER, 100, 901, SYN | ACK, 0),
            (22, SERVER, 101, 901, ACK, 7),
            (23, CLIENT, 901, 108, RST | ACK, 0),
        ]
    def test_delayed_ack_fails_packet_reconciliation_after_tuple_reuse(self):
        records = self.records()
        records.insert(10, (22, CLIENT, 107, 802, ACK, 0))
        with self.assertRaisesRegex(CaptureAmbiguity, 'ACK could belong to an earlier lifetime'):
            read_tcp_capture(make_pcap(records))

    def test_consumes_two_lifetimes_once_and_counts_retransmissions_per_lifetime(self):
        records = self.records()
        count, packets, flows = read_tcp_capture(make_pcap(records))
        used = set()
        first_send, first_receive = take_connection(packets, flows, used, CLIENT, 12, 18)
        second_send, second_receive = take_connection(packets, flows, used, CLIENT, 21, 24)
        self.assertEqual(count, len(records))
        self.assertEqual((first_send['unique'], first_send['repeated_payload']), (5, 5))
        self.assertEqual((first_receive['unique'], second_send['unique'], second_receive['unique']), (0, 0, 7))
        self.assertEqual(second_receive['repeated_payload'], 0)
        self.assertEqual(used, set(packets))
        with self.assertRaises(CaptureAmbiguity):
            take_connection(packets, flows, used, CLIENT, 21, 24)


if __name__ == '__main__':
    unittest.main()

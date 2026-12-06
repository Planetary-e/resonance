"""One IPv4 loopback exchange with known byte totals in both directions."""
import socket
from concurrent.futures import ThreadPoolExecutor

HOST = "127.0.0.1"
PORT = 49187
REQUEST_BYTES = 32768
REPLY_BYTES = 4096

def read_all(connection):
    total = 0
    while chunk := connection.recv(65536):
        total += len(chunk)
    return total

def serve(listener):
    connection, _ = listener.accept()
    with connection:
        connection.settimeout(5)
        received = read_all(connection)
        assert received == REQUEST_BYTES, received
        connection.sendall(b"r" * REPLY_BYTES)
        connection.shutdown(socket.SHUT_WR)
    return received

with socket.socket() as listener:
    listener.settimeout(5)
    listener.bind((HOST, PORT))
    listener.listen(1)
    with ThreadPoolExecutor(max_workers=1) as pool:
        server = pool.submit(serve, listener)
        with socket.create_connection((HOST, PORT), timeout=5) as client:
            client.sendall(b"q" * REQUEST_BYTES)
            client.shutdown(socket.SHUT_WR)
            received = read_all(client)
            assert received == REPLY_BYTES, received
        print(f"client_to_server={server.result()} server_to_client={received}")

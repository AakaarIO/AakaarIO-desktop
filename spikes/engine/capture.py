"""Catches every connection the engine tries to make, inside a private network.

capture.py <log file> <folder for the test authority> <port of the logging proxy>

- DNS: every name gets its own made-up address, and the name is logged.
- TCP: run.sh redirects everything that is not loopback to port 9999. TLS is opened with a
  certificate made on the spot by an authority only this test trusts, and the plain request
  is passed to the logging proxy, so its content can be read. Nothing leaves the machine.
"""
import json, os, socket, ssl, struct, subprocess, sys, threading, time

log_file, folder, proxy = sys.argv[1], sys.argv[2], int(sys.argv[3])
start, lock, names, contexts = time.time(), threading.Lock(), {}, {}


def log(**entry):
    with lock, open(log_file, "a") as f:
        f.write(json.dumps({"s": round(time.time() - start, 1), **entry}) + "\n")


def openssl(*args):
    subprocess.run(["openssl", *args], cwd=folder, check=True, capture_output=True)


openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj",
        "/CN=engine spike", "-keyout", "ca.key", "-out", "ca.pem")
openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=any", "-keyout", "any.key", "-out", "any.csr")


def context_for(name):
    with lock:
        if name not in contexts:
            with open(os.path.join(folder, "san"), "w") as f:
                f.write(f"subjectAltName=DNS:{name}")
            openssl("x509", "-req", "-in", "any.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
                    "-days", "2", "-extfile", "san", "-out", "any.pem")
            contexts[name] = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            contexts[name].load_cert_chain(os.path.join(folder, "any.pem"), os.path.join(folder, "any.key"))
        return contexts[name]


def dns():
    server = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    server.bind(("127.0.0.1", 53))
    while True:
        query, client = server.recvfrom(4096)
        labels, at = [], 12
        while query[at]:
            labels.append(query[at + 1 : at + 1 + query[at]].decode())
            at += query[at] + 1
        name, kind = ".".join(labels), struct.unpack(">H", query[at + 1 : at + 3])[0]
        if name not in names:
            names[name] = f"10.99.0.{len(names) + 1}"
            log(looked_up=name)
        reply = query[:2] + struct.pack(">HHHHH", 0x8180, 1, kind == 1, 0, 0) + query[12 : at + 5]
        if kind == 1:
            reply += b"\xc0\x0c" + struct.pack(">HHIH", 1, 1, 60, 4) + socket.inet_aton(names[name])
        server.sendto(reply, client)


def pipe(a, b):
    try:
        while data := a.recv(65536):
            b.sendall(data)
        b.shutdown(socket.SHUT_WR)
    except OSError:
        pass


def handle(client):
    target = client.getsockopt(socket.SOL_IP, 80, 16)  # SO_ORIGINAL_DST
    address, port = socket.inet_ntoa(target[4:8]), struct.unpack(">H", target[2:4])[0]
    name = next((n for n, a in names.items() if a == address), address)
    try:
        tls = client.recv(1, socket.MSG_PEEK) == b"\x16"
        log(connected=name, port=port, tls=tls)
        if tls:
            client = context_for(name).wrap_socket(client, server_side=True)
        upstream = socket.create_connection(("127.0.0.1", proxy))
        threading.Thread(target=pipe, args=(upstream, client), daemon=True).start()
        pipe(client, upstream)
    except OSError as error:
        log(failed=name, error=str(error))


threading.Thread(target=dns, daemon=True).start()
server = socket.create_server(("127.0.0.1", 9999))
print("ready", flush=True)
while True:
    threading.Thread(target=handle, args=(server.accept()[0],), daemon=True).start()

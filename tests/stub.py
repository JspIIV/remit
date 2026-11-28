"""A stub of the GenLayer runtime, enough to run contracts/remit.py in plain Python.

Remit's state, the token it names and the web are served from memory; the judges are a function the test sets.
"""

import io
import json
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
CONTRACT = os.path.join(HERE, "..", "contracts", "remit.py")


class _Store:
    def __init__(self, kind): self.kind = kind
    def __class_getitem__(cls, item): return cls("map" if isinstance(item, tuple) else "list")
    def make(self): return {} if self.kind == "map" else []


class _Address:
    def __init__(self, h): self.as_hex = str(h.as_hex if isinstance(h, _Address) else h)


class _Return:
    def __init__(self, calldata): self.calldata = calldata


class RoundFailed(Exception):
    pass


class _Res:
    def __init__(self, status, body): self.status, self.body = status, body


class Chain:
    def __init__(self):
        self.cases = {}      # id hex -> dict(payer, payee, token, amount, nonce, deadline, due, status, condition, source)
        self.tokens = {}     # address -> (symbol, decimals)
        self.emitted = []    # (id hex, verdict code, reason hex)
        self.down = False

    def open(self, h, payer, payee, token, amount, due, deadline, condition, source, status=1):
        self.cases[h] = dict(payer=payer, payee=payee, token=token, amount=amount, nonce=7, deadline=deadline, due=due, status=status,
                             condition=condition, source=source)


def make_interface(ch):
    def contract_interface(cls):
        name = cls.__name__

        class Proxy:
            def __init__(self, address):
                self.address = address.as_hex.lower() if isinstance(address, _Address) else str(address).lower()

            def view(self):
                if ch.down:
                    raise IOError("GenLayer Chain unreachable")
                if name == "Remit":
                    def core(h):
                        c = ch.cases.get(bytes(h).hex())
                        if c is None:
                            z = "0x" + "0" * 40
                            return (z, z, z, 0, 0, 0, 0, 0, 0)
                        return (c["payer"], c["payee"], c["token"], c["amount"], c["nonce"], c["deadline"], c["due"], 1, c["status"])
                    return types.SimpleNamespace(caseCore=core, caseCondition=lambda h: ch.cases[bytes(h).hex()]["condition"],
                                                 caseSource=lambda h: ch.cases[bytes(h).hex()]["source"])
                if name == "Token":
                    if self.address not in ch.tokens:
                        def nope():
                            raise RuntimeError("execution reverted")
                        return types.SimpleNamespace(symbol=nope, decimals=nope)
                    sym, dec = ch.tokens[self.address]
                    return types.SimpleNamespace(symbol=lambda: sym, decimals=lambda: dec)
                raise AssertionError(name)

            def emit(self, value=0):
                return types.SimpleNamespace(settle=lambda h, v, r: ch.emitted.append((bytes(h).hex(), int(v), bytes(r).hex())))

        return Proxy
    return contract_interface


class _Web:
    def __init__(self):
        self.pages = {}      # url -> (status, body)
        self.calls = []

    def get(self, url, headers=None):
        self.calls.append(url)
        if url not in self.pages:
            raise IOError("unreachable")
        status, body = self.pages[url]
        return _Res(status, body.encode() if isinstance(body, str) else body)


class _Nondet:
    def __init__(self):
        self.web = _Web()
        self.judge = None
        self.tasks = []

    def exec_prompt(self, task):
        self.tasks.append(task)
        return self.judge(task)


class _VM:
    Return = _Return

    def run_nondet(self, lead, agree):
        leader = lead()
        if not agree(_Return(leader)):
            raise RoundFailed("validators did not agree")
        return leader


def load():
    ch = Chain()
    gl = types.ModuleType("genlayer")
    gl.public = types.SimpleNamespace(write=lambda fn: fn, view=lambda fn: fn)
    gl.message = types.SimpleNamespace(sender_address=_Address("0x" + "1" * 40))
    gl.nondet = _Nondet()
    gl.vm = _VM()
    gl.storage = types.SimpleNamespace(TreeMap=_Store, DynArray=_Store)
    gl.contract = types.SimpleNamespace(Contract=object)
    gl.Address = _Address
    gl.u8 = gl.u64 = gl.u256 = int
    gl.evm = types.SimpleNamespace(contract_interface=make_interface(ch), bytes32=bytes)
    sys.modules["genlayer"] = gl
    module = types.ModuleType("remit_under_test")
    exec(compile(io.open(CONTRACT, encoding="utf-8").read(), CONTRACT, "exec"), module.__dict__)
    return module, gl, ch


def fresh(module, remit):
    c = module.RemitCourt.__new__(module.RemitCourt)
    for field, declared in module.RemitCourt.__annotations__.items():
        if isinstance(declared, _Store):
            setattr(c, field, declared.make())
    c.__init__(remit)
    return c

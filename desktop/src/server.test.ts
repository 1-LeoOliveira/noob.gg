import { describe, expect, it } from "vitest";
import { lanAddresses } from "./server";

const ip = (address: string, internal = false) => ({
  address,
  family: "IPv4" as const,
  internal,
  netmask: "",
  mac: "",
  cidr: null,
});

describe("lanAddresses", () => {
  it("lists private addresses, Wi-Fi first and virtual adapters last", () => {
    expect(
      lanAddresses({
        "vEthernet (WSL)": [ip("172.20.0.1")],
        Ethernet: [ip("10.0.0.5")],
        "Wi-Fi": [ip("192.168.0.12")],
        Loopback: [ip("127.0.0.1", true)],
        Public: [ip("200.1.2.3")],
      })
    ).toEqual(["192.168.0.12", "10.0.0.5", "172.20.0.1"]);
  });
});

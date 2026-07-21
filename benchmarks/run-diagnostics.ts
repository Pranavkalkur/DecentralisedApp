import {
  scanPorts,
  resolveDns,
  icmpPing,
  tcpPing,
  checkUrl,
  inspectTlsCert,
  runTraceroute,
} from '../apps/agent/src/diagnostics';

async function main() {
  console.log('🚀 STARTING SENTINEL EDGE NETWORK DIAGNOSTICS SUITE 🚀\n');

  // 1. DNS Resolution Check
  console.log('📡 [1/6] Running DNS Resolve on google.com...');
  const dnsRes = await resolveDns('google.com');
  console.log(JSON.stringify(dnsRes, null, 2));

  // 2. Latency Verification (ICMP & TCP)
  console.log('\n📡 [2/6] Running ICMP Ping to Google DNS (8.8.8.8)...');
  const icmpRes = await icmpPing('8.8.8.8');
  console.log(JSON.stringify(icmpRes, null, 2));

  console.log('\n📡 [2/6] Running TCP Handshake Ping to google.com:443...');
  const tcpRes = await tcpPing('google.com', 443);
  console.log(JSON.stringify(tcpRes, null, 2));

  // 3. Port Scanner Check
  console.log('\n📡 [3/6] Scanning TCP Ports [22, 80, 443, 3000] on google.com...');
  const portsRes = await scanPorts('google.com', [22, 80, 443, 3000]);
  console.log(JSON.stringify(portsRes, null, 2));

  // 4. HTTP Heath Check Timing Profile
  console.log('\n📡 [4/6] Running Socket-profiled HTTP health check on https://www.google.com...');
  const httpRes = await checkUrl('https://www.google.com');
  console.log(JSON.stringify(httpRes, null, 2));

  // 5. TLS Peer Certificate Inspection
  console.log('\n📡 [5/6] Inspecting TLS Certificate for github.com:443...');
  const tlsRes = await inspectTlsCert('github.com');
  console.log(JSON.stringify(tlsRes, null, 2));

  // 6. Traceroute Check
  console.log('\n📡 [6/6] Executing Traceroute to 8.8.8.8...');
  const traceRes = await runTraceroute('8.8.8.8');
  console.log({
    destination: traceRes.destination,
    hopsCount: traceRes.hops.length,
    firstHops: traceRes.hops.slice(0, 5), // Show first 5 hops to keep output clean
    error: traceRes.error,
  });

  console.log('\n✅ ALL NETWORK DIAGNOSTICS COMPLETED SUCCESSFULY!');
}

main().catch(console.error);

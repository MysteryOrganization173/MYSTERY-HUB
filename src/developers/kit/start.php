<?php
function api(string $path, ?array $data = null): array {
    $c = curl_init('https://mysterybundlehub.com/api/developers/test/v1/' . $path);
    curl_setopt_array($c, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . getenv('MH_TEST_KEY'),
            'Idempotency-Key: ' . getenv('MH_INTENT'), 'Content-Type: application/json']
    ]);
    if ($data) curl_setopt($c, CURLOPT_POSTFIELDS, json_encode($data, JSON_THROW_ON_ERROR));
    $raw = curl_exec($c);
    if ($raw === false) throw new RuntimeException(curl_error($c));
    $result = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if (curl_getinfo($c, CURLINFO_RESPONSE_CODE) !== 200)
        throw new RuntimeException(($result['code'] ?? 'offline') . ' ' . ($result['requestId'] ?? ''));
    return $result;
}
$items = array_values(array_filter(api('packages')['packages'], fn($p) => $p['available']));
if (!$items) throw new RuntimeException('No packages available');
$body = ['package_id' => $items[0]['id'], 'version' => $items[0]['version'], 'recipient' => '0241234567'];
if (api('recipients/check', $body)['eligibility_status'] !== 'eligible') throw new RuntimeException('Review recipient');
$order = api('orders', $body);
print_r(api('orders/' . $order['id']));

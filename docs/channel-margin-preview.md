# Channel margin preview

Use this calculator to test one data package at a time before considering a developer price, a reseller wholesale price or a sub-agent offer. Each price covers the complete package. Enter separate costs for each channel, including for different sizes on the same network.

The result is a simulation. It cannot approve a supplier mapping, fund a wallet, set prices, create accounts, accept payment or allocate real earnings. No supplier, customer, database or payment provider is contacted by the calculation. A clean result only means the entered figures met the specified checks.

## Run the example

From the repository root with dependencies installed, run the following command. Use a copy of [the example](channel-margin-example.json) for private scenarios and keep real commercial terms out of source control.

```sh
node --import tsx --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { previewChannelMargins } from './server/services/channelMarginPreview.ts';
const input = JSON.parse(readFileSync('docs/channel-margin-example.json', 'utf8'));
console.log(JSON.stringify(previewChannelMargins(input), null, 2));
JS
```

The admin route accepts the same JSON through `POST /api/admin/website-builder/reseller-wholesale/margins`. The normal admin authorization and sensitive action rate limit apply. The data under `data` includes `simulationOnly`, currency, catalogue identity, both calculations and a list of issues. The response has no apply token. Unknown fields, aliases, extra agent levels, unsupported methods and invalid amounts fail validation. Keep using the separate wholesale preview and its fresh supplier checks before any price change.

## Assumptions

Provide every field. Money is in integer pesewas. Rates are whole basis points, so 195 represents 1.95%. Every channel needs an explicit supplier cost, processor rate, fixed processor fee, other cost per delivered order and minimum platform contribution. Include allowances for SMS, refunds, failed fulfilment, support, promotions, supplier funding, tax and other applicable expenses in `otherCostMinor`. Enter zero only when deliberately testing an alternative without those costs. The model assumes a linear fee plus a fixed charge, rounded half up. It does not implement caps or a negotiated rate schedule.

The example uses the founder's historical MTN 1 GB assumptions and [Paystack's published Ghana rates](https://support.paystack.com/en/articles/2130306) as a sensitivity test. Actual supplier quotations, payment terms, processor rounding and reseller permissions need separate verification. A pricing example gives no assurance of stock or fulfilment.

## Developer funding

Only the principal becomes purchasing credit. The model reuses the existing optional Mobile Money surcharge calculation, with `passMomoFee` false for card or manual deposits. For manual transfers enter the actual channel costs. The processor fee applies to the full payment including any surcharge. Excess fee recovery is separate from product margin.

The model allocates the uncovered deposit fee in proportion to credit spent. It rounds that cost up once per previewed unit or once for the entire batch. Multiplying a rounded single-order figure by batch size can overstate costs. Unused purchasing credit remains owed to the developer. The minimum price reaches the chosen per-order contribution target at the modelled funding rate. A null floor means no qualifying price fits this deposit.

In the example, GH₵100 buys 25 orders at GH₵3.99, leaving GH₵0.25 of purchasing credit. At GH₵3.90 supplier cost, their combined spread is GH₵2.25. Absorbing the GH₵1.95 processing cost leaves GH₵0.30 before other expenses. Each row below changes only the stated assumption. The minimum price targets one pesewa of platform contribution per order.

| Scenario | Contribution on 25 orders | Minimum unit price |
| --- | ---: | ---: |
| Base case | GH₵0.30 | GH₵3.99 |
| Add GH₵0.01 other cost per order | GH₵0.05 | GH₵4.00 |
| Add GH₵0.02 other cost per order | −GH₵0.20 | GH₵4.01 |
| Raise supplier price to GH₵3.95 | −GH₵0.95 | GH₵4.04 |
| Model the optional 2% Mobile Money surcharge | GH₵2.25 | GH₵3.91 |

## Reseller and sub-agent

Use `subAgentCostMinor: null` for a direct reseller. For one parent and one sub-agent, enter the total wholesale price the parent charges the sub-agent. On a completed sale the parent spread is that price less the platform wholesale. The final seller gets retail less its own cost and the processing reserve. A reserve shortfall reduces platform contribution. Any excess reserve remains separate. This prevents double-counting the processing fee.

In the example, the customer pays GH₵5.50. The processor takes GH₵0.11, the supplier costs GH₵3.95, the platform retains GH₵0.14, the parent earns GH₵0.20 and the final seller earns GH₵1.10. Figures precede withdrawal fees and other unmodelled expenses. No earnings are posted.

The seller floor covers the current seller cost and seller target under the selected reserve. The platform wholesale floor assumes the entered retail price, includes any reserve shortfall and respects the developer price. Rerun the complete scenario when any input changes. Negative amounts and issues identify losses rather than clamping them to zero. Refunds, reversals, unsettled cash, available float and payout eligibility still require separate operational checks.

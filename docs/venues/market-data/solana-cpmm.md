# Solana CPMM quote

A constant-product bonding curve, read from the account layout used by the
curve-launchpad client, drawn as a one-level book.

This is not a recorder. Nothing here opens a Solana RPC, writes a segment, or
submits an order. A live Solana feed has to be measured on a recording before
it can join the recorder list, and this work did not include one. What it does
include is the quote: virtual reserves plus real reserves, the uncapped quote
a sale of base returns, and the quote a purchase of base costs.

`monte_market_data::solana_cpmm::book_snapshot` turns the one-atom bid and ask
into a `BookSnapshot`. `MarketDataEngine::on_book_snapshot` applies that
snapshot the same way it applies any other book, and the engine's aggregate
book is what a strategy prices against.

The quote mint defaults to wrapped SOL when the account is the short legacy
layout or the mint field is all zeros. No endpoint and no key is compiled in.

## Provenance

The layout and the uncapped quote are `web/src/lib/curveSim.ts` from
`~/triton/curve-launchpad` on Jarett's MacBook Pro, May 2026, branch
`feature/stacc-rewrite`. The remote is
[staccDOTsol/curve-launchpad](https://github.com/staccDOTsol/curve-launchpad),
a fork of rckprtr's launchpad. That file ports
`staccana_meme_nav::ConstantProductMarket::cumulative_quote_out_uncapped`.

## Recording

There is no recorder. Do not point a unit at this module.

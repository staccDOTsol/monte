# Why this is not a monte venue

Monte's extension points are a recorder, a live order-entry venue (recorded first, with a measured queue model), a signal, an actor, and the shared EVM fee and personal-sign helpers. This package does not emit venue events and does not run on the strategy engine. Inventing a venue for it would guess a queue model, which the new-venue checklist forbids. It stays standalone. Settlement gas and the namespace personal-sign digest are wired in separate changes on the EVM order-entry modules.

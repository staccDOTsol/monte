const std = @import("std");
const codec = @import("mxfp4_codec.zig");

test "UE8M0 scale 127 is one and 255 is refused" {
    try std.testing.expectEqual(@as(f64, 1), try codec.scale64(127));
    try std.testing.expectEqual(@as(f64, 2), try codec.scale64(128));
    try std.testing.expectEqual(@as(f64, 0.5), try codec.scale64(126));
    try std.testing.expectError(error.BadMxfp4Scale, codec.scale64(255));
}

test "E2M1 codes and both nibble orders" {
    try std.testing.expectEqual(@as(f64, 0), codec.code64(0));
    try std.testing.expectEqual(@as(f64, 0.5), codec.code64(1));
    try std.testing.expectEqual(@as(f64, 6), codec.code64(7));
    try std.testing.expectEqual(@as(f64, -1.5), codec.code64(8 | 3));
    try std.testing.expectEqual(@as(u8, 0x1), codec.nibble(0x21, 0, .low_first));
    try std.testing.expectEqual(@as(u8, 0x2), codec.nibble(0x21, 1, .low_first));
    try std.testing.expectEqual(@as(u8, 0x2), codec.nibble(0x21, 0, .high_first));
}

test "decodeBlock multiplies the nibble by the scale on CPU" {
    var bytes: [16]u8 = @splat(0);
    bytes[0] = 0x21;
    var out: [32]f64 = undefined;
    try codec.decodeBlock(&bytes, 128, .low_first, &out);
    try std.testing.expectEqual(@as(f64, 1), out[0]);
    try std.testing.expectEqual(@as(f64, 2), out[1]);
    try std.testing.expectEqual(@as(f64, 0), out[2]);
    try std.testing.expectError(error.BadMxfp4Scale, codec.decodeBlock(&bytes, 255, .low_first, &out));
}

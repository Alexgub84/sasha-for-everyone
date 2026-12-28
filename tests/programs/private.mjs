// Prints every kind of value a failure must not show, then stops.
const env = process.env;
for (const [name, value] of Object.entries(env)) {
  if (/KEY|TOKEN|SECRET|ACCOUNT|DATABASE_URL/.test(name)) console.log(value);
}
console.log(
  Buffer.from(env.GOOGLE_SERVICE_ACCOUNT_JSON, "base64").toString("utf8")
);
console.log("call +972 50-000-0001 or (050) 000-0002 or 050 000 0003");
console.log("972500000004@c.us +44 7700 900123 050.000.0005");
console.log("write to dana.cohen+x@example.co.il");
console.log("key sk-ant-api03-abcdefghij1234567890 EAAGabcdefghij1234567890");
console.log("ya29.a0AfH6SMBabcdefghij AIzaSyAabcdefghij1234567890abcdefgh");
console.log("jwt eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJhIn0.c2lnbmF0dXJl");
process.exit(3);

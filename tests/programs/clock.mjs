const now = new Date();
console.log(now.toISOString());
console.log(now.getHours(), Intl.DateTimeFormat().resolvedOptions().timeZone);

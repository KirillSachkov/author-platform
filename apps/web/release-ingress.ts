import { connect, createServer } from "node:net";

// Only this TCP listener joins both networks. TLS terminates in the isolated web service.
createServer((client) => {
  const web = connect(8080, "web");
  client.on("error", () => web.destroy());
  web.on("error", () => client.destroy());
  client.on("close", () => web.destroy());
  web.on("close", () => client.destroy());
  client.pipe(web).pipe(client);
}).listen(8080);

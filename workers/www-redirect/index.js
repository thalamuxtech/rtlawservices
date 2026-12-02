// Sends the www. addresses to the address without www, keeping the path and
// query, so search engines and bookmarks use one address:
//   www.rtlawservices.com        -> https://rtlawservices.com
//   www.group.rtlawservices.com  -> https://group.rtlawservices.com
const redirect = {
  fetch(request) {
    const url = new URL(request.url);
    url.protocol = "https:";
    url.hostname = url.hostname.startsWith("www.") ? url.hostname.slice(4) : "rtlawservices.com";
    return Response.redirect(url.toString(), 301);
  },
};

export default redirect;

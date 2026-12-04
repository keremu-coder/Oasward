/** The staff invitation message. The token rides in the link after a "#", which browsers never send to any server. */
export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/platform-support#invite=${encodeURIComponent(token)}`;
}

export function inviteEmail(input: { origin: string; token: string; name: string; hours: number }): { subject: string; text: string } {
  const hours = input.hours === 1 ? "1 hour" : `${input.hours} hours`;
  return {
    subject: "Your Oasward staff invitation",
    text: [
      `Hello ${input.name},`,
      "",
      "You have been invited to join the Oasward support team.",
      "",
      `Open this link on your own phone and register a passkey. It works once and stops working in ${hours}:`,
      inviteLink(input.origin, input.token),
      "",
      "If you were not expecting this, do not open it. Tell the person who runs Oasward support and they can cancel it.",
    ].join("\n"),
  };
}

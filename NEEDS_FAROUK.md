# Needs Farouk

Things only Farouk can decide, pay for, or sign into. Everything else keeps
moving without him. Sorted by what unblocks the most work first.

## 1. OTP provider and a spend ceiling

Every real phone-verified booking depends on this, and it costs money per
message. Needs: which provider (Vodafone Cash is not a sender; the usual
choices in Egypt are a local SMS aggregator or a provider like Twilio), and a
monthly ceiling so a runaway loop cannot spend without bound.

Until then the app uses the development sign-in only. It already refuses to
exist when the app runs in production, so it cannot leak into a real launch.

## 2. Server and domain

Nothing is deployed anywhere. Needed before any pilot restaurant can be given
a link: a small host, a domain, HTTPS, and a staging copy. The run report has
the cost options; no money has been spent.

## 3. Google Play account

A paid developer account, and the app must be signed for release. Nothing has
been published and nothing has been paid for.

## 4. Licence

Already decided: DineHub is sold to restaurants, not distributed, so no
LICENSE file is added. Listed here only so it is not asked again.

## 5. Dependabot backlog

22 open upgrade pull requests, including majors in react-native, TypeScript,
PostgreSQL and pytest. Farouk said he would take them. They are still open.

## 6. Real payment gateway for the deposit

The deposit is a manual transfer that reception reviews. A real gateway
(Paymob or Fawry) is a later decision with commercial terms, so it is out of
scope for now and tracked here.

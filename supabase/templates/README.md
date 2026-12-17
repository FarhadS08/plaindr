# Email templates

Supabase sends these emails. It does not read this folder: after a change, paste
the file into the dashboard under Authentication > Emails.

| File | Template in Supabase | Subject |
| --- | --- | --- |
| `confirm-signup.html` | Confirm sign up | Confirm your email for Plaindr |

- Deploy the website first if an image is new: emails load images from plaindr.com.
- The logo has a solid background on purpose. Some mail apps darken emails by
  force, and a black logo on a transparent background would disappear.

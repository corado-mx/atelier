# Creating the server

```sh
export TF_VAR_hostinger_api_token="$(bws secret get 1b2c3d | jq -r .value)"
cd infra/tofu
tofu init
tofu plan
tofu apply -auto-approve
```
